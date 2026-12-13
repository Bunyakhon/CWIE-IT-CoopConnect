const crypto = require('node:crypto');
const { Op } = require('sequelize');
const r = require('./coopActivityRules');
const studentFields = ['id','title','description','category','starts_at','ends_at','timezone','location','meeting_url','status','published_at','version','createdAt','updatedAt','academic_year','is_all_day','schedule_presentation']; // Authenticated Student projection, not the public Index.
const staffFields = [...studentFields,'internal_notes','created_by','updated_by','created_by_admin','updated_by_admin','show_on_index'];
const indexFields = ['id','title','description','category','starts_at','ends_at','timezone','location','status','academic_year','is_all_day','schedule_presentation'];
const groupFields = ['id','academic_year','cohort_year','year_level','display_name','display_order','version','header_tone'];
const annualIntegrity = require('../db/coopActivityAnnualIntegrity');
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const duplicate = row => hash([row.title.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim(), row.starts_at.toISOString(), row.ends_at.toISOString()]);
function createCoopActivityService(m) {
  const groupProject = group => Object.fromEntries(groupFields.map(key => [key, group[key]]));
  const targets = () => ({ model: m.CoopActivityTarget, as: 'targets', separate: true, attributes: ['group_id'],
    include: [{ model: m.CoopActivityGroup, as: 'group', attributes: groupFields }], order: [['group_id','ASC']] });
  const project = (row, staff) => ({ ...Object.fromEntries((staff ? staffFields : studentFields).map(key => [key, row[key]])),
    groups: (row.targets || []).map(target => groupProject(target.group)).sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0) });
  async function schema() {
    const [[row]] = await m.sequelize.query(`SELECT to_regclass('public.coop_activities') AS activities,to_regclass('public.coop_activity_history') AS history,
      to_regclass('public.coop_activity_groups') AS groups,to_regclass('public.coop_activity_targets') AS targets,
      (SELECT count(*)::int FROM pg_attribute WHERE attrelid=to_regclass('public.coop_activities') AND attname::text IN ('academic_year','is_all_day','show_on_index','schedule_presentation') AND NOT attisdropped) AS annual_columns,
      EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.coop_activity_groups') AND attname::text='header_tone' AND NOT attisdropped) AS header_tone,
      (SELECT count(*)::int FROM pg_constraint WHERE connamespace='public'::regnamespace AND convalidated AND conname IN (:constraints)) AS annual_constraints,
      (SELECT count(*)::int FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE c.relnamespace='public'::regnamespace AND i.indisvalid AND i.indisready AND c.relname IN ('coop_activity_groups_cohort_level','coop_activity_groups_name','coop_activity_targets_group_year','coop_activities_annual_lookup')) AS annual_indexes`,
    { replacements: { constraints: annualIntegrity.constraints.map(item => item.name) } });
    if (!row.activities || !row.history || !row.groups || !row.targets || !row.header_tone || row.annual_columns !== 4 || row.annual_constraints !== annualIntegrity.constraints.length || row.annual_indexes !== 4)
      r.fail(503, 'ACTIVITY_SCHEMA_REQUIRED', 'กำหนดการประจำปียังไม่พร้อมใช้งาน กรุณาติดต่อผู้ดูแล');
  }
  const actor = (claims, transaction) => require('./coopWorkspaceAccess').resolveStaffActor(m, claims, transaction, true);
  async function audit(row, staff, action, reason, transaction) {
    await row.reload({ include: [targets()], transaction });
    await m.CoopActivityHistory.create({ activity_id: row.id, version: row.version, action, staff_id: staff.role === 'department_staff' ? staff.id : null, admin_id: staff.role === 'super_admin' ? staff.id : null, actor_name: `${staff.first_name} ${staff.last_name}`, reason, snapshot: project(row, true) }, { transaction });
  }
  async function list(query = {}, staff = false) {
    await schema(); r.body(query, ['search','category','status','from','to','limit','offset','academic_year']);
    const where = {}, search = r.text(query.search, false, 100);
    if (!staff) { where.published_at = { [Op.ne]: null }; where.status = { [Op.in]: ['published','canceled'] }; }
    if (query.academic_year === 'legacy') where.academic_year = null;
    else if (query.academic_year !== undefined && query.academic_year !== '') where.academic_year = r.academicYear(Number(query.academic_year));
    if (query.status) { if (!(staff ? ['draft','published','canceled'] : ['published','canceled']).includes(query.status)) r.fail(400,'INVALID_STATUS','สถานะไม่ถูกต้อง'); where.status = query.status; }
    if (query.category) { if (!r.categories.includes(query.category)) r.fail(400,'INVALID_CATEGORY','ประเภทไม่ถูกต้อง'); where.category = query.category; }
    if (search) { const pattern = `%${search.replace(/[\\%_]/g,'\\$&')}%`; where[Op.or] = ['title','description','location'].map(key => ({ [key]: { [Op.iLike]: pattern } })); }
    const from = query.from ? r.dateTime(query.from) : null, to = query.to ? r.dateTime(query.to) : null;
    if (from && to && to <= from) r.fail(400,'INVALID_RANGE','ช่วงวันที่ไม่ถูกต้อง');
    if (from) where.ends_at = { [Op.gt]: from }; if (to) where.starts_at = { [Op.lt]: to };
    const number = (value, fallback, max) => { if (value === undefined) return fallback; if (!/^\d+$/.test(String(value)) || Number(value) > max) r.fail(400,'INVALID_PAGE','ช่วงรายการไม่ถูกต้อง'); return Number(value); };
    const limit = number(query.limit, 100, 200), offset = number(query.offset, 0, 1000000); if (!limit) r.fail(400,'INVALID_PAGE','จำนวนรายการต้องมากกว่าศูนย์');
    const result = await m.CoopActivity.findAndCountAll({ where, attributes: staff ? staffFields : studentFields, include: [targets()], order: [['starts_at','ASC'],['id','ASC']], limit, offset });
    return { activities: result.rows.map(row => project(row, staff)), total: result.count, limit, offset };
  }
  async function detail(id, staff = false) {
    await schema(); const row = await m.CoopActivity.findOne({ where: { id: r.uuid(id), ...(!staff && { published_at: { [Op.ne]: null }, status: { [Op.in]: ['published','canceled'] } }) }, attributes: staff ? staffFields : studentFields, include: [targets()] });
    if (!row) r.fail(404,'ACTIVITY_NOT_FOUND','ไม่พบกิจกรรม');
    return { activity: project(row,staff), ...(staff && { history: (await m.CoopActivityHistory.findAll({ where: { activity_id: id }, order: [['version','ASC']] })).map(e => e.toJSON()) }) };
  }
  async function selectedGroups(values, transaction, previous = null) {
    const columns = values.schedule_presentation.column_ids;
    if (columns) {
      const displayGroups = await m.CoopActivityGroup.findAll({ where: { id: { [Op.in]: columns }, academic_year: values.academic_year }, attributes: ['id'], order: [['id','ASC']], transaction, lock: transaction.LOCK.SHARE });
      if (displayGroups.length !== columns.length) r.fail(400,'PRESENTATION_YEAR_MISMATCH','คอลัมน์แสดงผลต้องเป็นกลุ่มในปีการศึกษาของกิจกรรม');
    }
    const groups = values.group_ids.length ? await m.CoopActivityGroup.findAll({ where: { id: { [Op.in]: values.group_ids } }, order: [['id','ASC']], transaction, lock: transaction.LOCK.SHARE }) : [];
    if (groups.length !== values.group_ids.length || groups.some(group => group.academic_year !== values.academic_year)) r.fail(400,'GROUP_YEAR_MISMATCH','กลุ่มนักศึกษาต้องอยู่ในปีการศึกษาเดียวกับกิจกรรม');
    const legacyPublished = previous?.published_at && previous.academic_year === null && values.academic_year === null;
    if (values.status === 'published' && !legacyPublished && (!values.academic_year || !groups.length)) r.fail(400,'ANNUAL_TARGETS_REQUIRED','กรุณาระบุปีการศึกษาและอย่างน้อยหนึ่งกลุ่มก่อนเผยแพร่');
    return groups.map(groupProject);
  }
  async function replaceTargets(row, group_ids, transaction) {
    if (group_ids.length) await m.CoopActivityTarget.bulkCreate(group_ids.map(group_id => ({ activity_id: row.id, group_id, academic_year: row.academic_year })), { transaction });
  }
  async function schedule(query = {}, audience = 'student') {
    await schema(); r.body(query, ['academic_year','search','category','status']);
    const staff = audience === 'staff', index = audience === 'public';
    const visible = staff ? {} : { published_at: { [Op.ne]: null }, status: { [Op.in]: ['published','canceled'] }, ...(index && { show_on_index: true }) };
    const yearRows = await m.CoopActivity.findAll({ where: { ...visible, academic_year: { [Op.ne]: null } }, attributes: ['academic_year'], group: ['academic_year'], order: [['academic_year','DESC']] });
    const groupYears = staff ? await m.CoopActivityGroup.findAll({ attributes: ['academic_year'], group: ['academic_year'] }) : [];
    const periods = staff ? await m.CoopAcademicPeriod.findAll({ attributes: ['academic_year'], group: ['academic_year'] }) : [];
    const years = [...new Set([...yearRows,...groupYears,...periods].map(row => row.academic_year))].sort((a,b) => b-a);
    const academic_year = query.academic_year === 'legacy' && staff ? null : query.academic_year ? r.academicYear(Number(query.academic_year)) : years[0] ?? null;
    if (!staff && (academic_year === null || !years.includes(academic_year))) return { academic_year, years, groups: [], activities: [] };
    const where = { ...visible, academic_year };
    if (query.status) {
      if (!(staff ? ['draft','published','canceled'] : ['published','canceled']).includes(query.status)) r.fail(400,'INVALID_STATUS','สถานะไม่ถูกต้อง');
      where.status = query.status;
    }
    if (query.category) { if (!r.categories.includes(query.category)) r.fail(400,'INVALID_CATEGORY','ประเภทไม่ถูกต้อง'); where.category = query.category; }
    const search = r.text(query.search,false,100);
    if (search) where.title = { [Op.iLike]: `%${search.replace(/[\\%_]/g,'\\$&')}%` };
    const rows = await m.CoopActivity.findAll({ where, attributes: index ? indexFields : staff ? staffFields : studentFields, include: [targets()], order: [['starts_at','ASC'],['ends_at','ASC'],['id','ASC']] });
    const groups = academic_year === null ? [] : await m.CoopActivityGroup.findAll({ where: { academic_year }, order: [['display_order','ASC'],['id','ASC']] });
    // Index has its own allowlists, including a minimal group projection; no meeting URL or actor metadata.
    const publicGroup = group => ({ id: group.id, display_name: group.display_name, display_order: group.display_order, header_tone: group.header_tone });
    return { academic_year, years, groups: groups.map(index ? publicGroup : groupProject),
      activities: rows.map(row => index ? { ...Object.fromEntries(indexFields.map(field => [field,row[field]])), groups: (row.targets || []).map(target => publicGroup(target.group)) } : project(row,staff)) };
  }
  async function saveGroup(staffId, id, input) {
    await schema(); const values = r.groupInput(input, !!id);
    return m.sequelize.transaction(async transaction => {
      const principal = await actor(staffId, transaction);
      let row;
      if (!id) row = await m.CoopActivityGroup.create(values, { transaction });
      else {
        row = await m.CoopActivityGroup.findByPk(r.uuid(id), { transaction, lock: transaction.LOCK.UPDATE });
        if (!row) r.fail(404,'GROUP_NOT_FOUND','ไม่พบกลุ่มนักศึกษา');
        if (row.version !== r.version(input.version)) r.fail(409,'STALE_GROUP','กลุ่มเปลี่ยนแล้ว กรุณาเปิดข้อมูลล่าสุด');
        if (row.academic_year !== values.academic_year) r.fail(400,'GROUP_YEAR_IMMUTABLE','ปีการศึกษาของกลุ่มเดิมเปลี่ยนไม่ได้ กรุณาสร้างกลุ่มสำหรับปีใหม่');
        await row.update({ ...values, version: row.version + 1 }, { transaction });
      }
      await m.CoopActivityGroupHistory.create({ group_id: row.id, version: row.version, action: id ? 'updated' : 'created',
        staff_id: principal.role === 'department_staff' ? principal.id : null,
        admin_id: principal.role === 'super_admin' ? principal.id : null,
        actor_name: [principal.first_name, principal.last_name].filter(Boolean).join(' '),
        reason: id ? 'แก้ไขกลุ่มนักศึกษา' : 'สร้างกลุ่มนักศึกษา', snapshot: groupProject(row), created_at: new Date() }, { transaction });
      await actor(staffId, transaction);
      return { group: groupProject(row) };
    });
  }
  async function create(staffId, input) {
    await schema(); const values = r.activityInput(input), key = r.uuid(input.creation_key);
    return m.sequelize.transaction(async transaction => {
      const staff = await actor(staffId,transaction);
      // Serialize retries across actors before checking the durable idempotency record.
      await m.sequelize.query('SELECT pg_advisory_xact_lock(hashtextextended(:key,0))', { replacements: { key }, transaction });
      const existing = await m.CoopActivity.findOne({ where: { creation_key: key }, transaction });
      const { group_ids, ...attributes } = values;
      const { academic_year,is_all_day,show_on_index,schedule_presentation,...legacyValues } = attributes;
      // Retry an original pre-annual request even if its activity has since adopted an academic year.
      const legacyReplay = existing && !['academic_year','is_all_day','show_on_index','group_ids','schedule_presentation'].some(field => Object.hasOwn(input,field)) && existing.creation_hash === hash(legacyValues);
      if (legacyReplay) {
        if ((staff.role === 'super_admin' ? existing.created_by_admin !== staff.id || existing.created_by !== null : existing.created_by !== staff.id || existing.created_by_admin !== null)) r.fail(409,'CREATION_KEY_CONFLICT','รหัสการบันทึกถูกใช้งานแล้ว');
        await existing.reload({ include: [targets()], transaction }); await actor(staffId, transaction); return { activity: project(existing,true), replayed: true };
      }
      if (existing) {
        // A later group rename must not change the identity of an original creation retry.
        const created = await m.CoopActivityHistory.findOne({ where: { activity_id: existing.id, version: 1, action: 'created' }, attributes: ['snapshot'], transaction });
        const groups = (created?.snapshot?.groups || []).map(groupProject).sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
        const retryAttributes = { ...attributes };
        if (!Object.hasOwn(input,'schedule_presentation') && !Object.hasOwn(created?.snapshot || {},'schedule_presentation')) delete retryAttributes.schedule_presentation;
        if ((staff.role === 'super_admin' ? existing.created_by_admin !== staff.id || existing.created_by !== null : existing.created_by !== staff.id || existing.created_by_admin !== null) || JSON.stringify(groups.map(group => group.id)) !== JSON.stringify(group_ids.map(id => id.toLowerCase()).sort()) || existing.creation_hash !== hash({ ...retryAttributes, groups })) r.fail(409,'CREATION_KEY_CONFLICT','รหัสการบันทึกถูกใช้งานแล้ว');
        await existing.reload({ include: [targets()], transaction }); await actor(staffId, transaction); return { activity: project(existing,true), replayed: true };
      }
      const groups = await selectedGroups(values,transaction);
      const creation_hash = hash({ ...attributes, groups });
      const row = await m.CoopActivity.create({ ...attributes, timezone: 'Asia/Bangkok', version: 1, created_by: staff.role === 'department_staff' ? staff.id : null, updated_by: staff.role === 'department_staff' ? staff.id : null, created_by_admin: staff.role === 'super_admin' ? staff.id : null, updated_by_admin: staff.role === 'super_admin' ? staff.id : null, creation_key: key, creation_hash, duplicate_key: duplicate(values), published_at: values.status === 'published' ? new Date() : null }, { transaction });
      await replaceTargets(row,group_ids,transaction);
      await audit(row,staff,'created','',transaction); await actor(staffId, transaction); return { activity: project(row,true), replayed: false };
    });
  }
  async function update(staffId, id, input, cancel = false) {
    await schema(); r.uuid(id);
    if (cancel) r.body(input,['version','reason']);
    const expected = r.version(input.version), reason = r.text(input.reason,true,2000);
    return m.sequelize.transaction(async transaction => {
      const staff = await actor(staffId,transaction), row = await m.CoopActivity.findByPk(id,{ transaction, lock: transaction.LOCK.UPDATE });
      if (!row) r.fail(404,'ACTIVITY_NOT_FOUND','ไม่พบกิจกรรม');
      if (row.version !== expected) r.fail(409,'STALE_ACTIVITY','ข้อมูลเปลี่ยนแล้ว กรุณาโหลดกิจกรรมล่าสุดก่อนแก้ไข');
      if (row.status === 'canceled') r.fail(409,'ACTIVITY_CANCELED','กิจกรรมถูกยกเลิกแล้ว');
      await row.reload({ include: [targets()], transaction });
      const values = cancel ? {} : r.activityInput(input,true,project(row,true));
      if (!cancel && row.published_at && values.status !== 'published') r.fail(409,'ALREADY_PUBLISHED','กิจกรรมเผยแพร่แล้ว หากไม่จัดกิจกรรมให้ยกเลิกพร้อมเหตุผล');
      if (!cancel) await selectedGroups(values,transaction,row);
      const { group_ids, ...attributes } = values;
      if (!cancel) await m.CoopActivityTarget.destroy({ where: { activity_id: row.id }, transaction }); // Replace links only; activity/history are retained.
      await row.update({ ...attributes, ...(cancel ? { status: 'canceled' } : { duplicate_key: duplicate(values), published_at: row.published_at || (values.status === 'published' ? new Date() : null) }), version: row.version+1, updated_by: staff.role === 'department_staff' ? staff.id : null, updated_by_admin: staff.role === 'super_admin' ? staff.id : null }, { transaction });
      if (!cancel) await replaceTargets(row,group_ids,transaction);
      await audit(row,staff,cancel ? 'canceled' : 'updated',reason,transaction); await actor(staffId, transaction); return { activity: project(row,true) };
    });
  }
  return { list, detail, create, update, schedule, saveGroup };
}
module.exports = { createCoopActivityService };
