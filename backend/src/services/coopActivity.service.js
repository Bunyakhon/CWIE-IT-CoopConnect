const crypto = require('node:crypto');
const { Op, QueryTypes } = require('sequelize');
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
    const historyYears = staff ? await m.sequelize.query(`SELECT DISTINCT CASE WHEN snapshot->>'academic_year' ~ '^[0-9]{1,4}$'
      THEN (snapshot->>'academic_year')::int END AS academic_year FROM public.coop_activity_group_history`, {type:QueryTypes.SELECT}) : [];
    const years = [...new Set([...yearRows,...groupYears,...periods,...historyYears].map(row => row.academic_year).filter(year=>Number.isInteger(year) && year>0))].sort((a,b) => b-a);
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
    await schema(); r.body(input,['academic_year','cohort_year','year_level','display_name','display_order','header_tone',...(id ? ['version'] : [])]);
    const year = r.academicYear(input.academic_year);
    return m.sequelize.transaction(async transaction => {
      const principal = await actor(staffId, transaction);
      await m.sequelize.query('SELECT pg_advisory_xact_lock(hashtextextended(:key,0))', {replacements:{key:`f06-groups-${year}`},transaction});
      let row;
      if (id) {
        row = await m.CoopActivityGroup.findByPk(r.uuid(id), { transaction, lock: transaction.LOCK.UPDATE });
        if (!row) r.fail(404,'GROUP_NOT_FOUND','ไม่พบกลุ่มนักศึกษา');
        if (row.version !== r.version(input.version)) r.fail(409,'STALE_GROUP','กลุ่มเปลี่ยนแล้ว กรุณาเปิดข้อมูลล่าสุด');
        if (row.academic_year !== year) r.fail(400,'GROUP_YEAR_IMMUTABLE','ปีการศึกษาของกลุ่มเดิมเปลี่ยนไม่ได้ กรุณาสร้างกลุ่มสำหรับปีใหม่');
        if (row.version >= 2147483647) r.fail(409,'GROUP_VERSION_LIMIT','เวอร์ชันกลุ่มถึงขีดจำกัด ไม่สามารถแก้ไขได้');
      }
      const cohort = r.academicYear(input.cohort_year ?? row?.cohort_year);
      if (input.display_name !== undefined && typeof input.display_name !== 'string') r.fail(400,'INVALID_GROUP','ชื่อกลุ่มไม่ถูกต้อง');
      const level = input.year_level ?? (row?.cohort_year === cohort ? row.year_level : year-cohort+1);
      const name = `นักศึกษาปี ${level} (รหัส ${String(cohort).slice(-2)})`;
      const display_order = row?.display_order ?? ((await m.CoopActivityGroup.max('display_order',{where:{academic_year:year},transaction})) ?? -1)+1;
      const values = r.groupInput({...input, academic_year:year,cohort_year:cohort,year_level:level,
        display_name: input.display_name === undefined ? row?.display_name || name : input.display_name.trim() || name,
        display_order:input.display_order ?? display_order,
        header_tone:input.header_tone ?? (row?.cohort_year === cohort ? row.header_tone : level===4 ? 'yellow' : level===3 ? 'blue' : 'neutral')}, !!id);
      if (id) await row.update({...values,version:row.version+1},{transaction});
      else row = await m.CoopActivityGroup.create(values,{transaction});
      await m.CoopActivityGroupHistory.create({ group_id: row.id, version: row.version, action: id ? 'updated' : 'created',
        staff_id: principal.role === 'department_staff' ? principal.id : null,
        admin_id: principal.role === 'super_admin' ? principal.id : null,
        actor_name: [principal.first_name, principal.last_name].filter(Boolean).join(' '),
        reason: id ? 'แก้ไขกลุ่มนักศึกษา' : 'สร้างกลุ่มนักศึกษา', snapshot: groupProject(row), created_at: new Date() }, { transaction });
      await actor(staffId, transaction);
      return { group: groupProject(row) };
    });
  }
  // A write endpoint, never a side effect of a viewer's GET. Existing groups/revisions are untouched.
  async function automaticGroups(claims, input) {
    await schema(); r.body(input, ['academic_year']); const year = r.academicYear(input.academic_year);
    if (year < 544) r.fail(400,'INVALID_ACADEMIC_YEAR','กรุณาเลือกปีการศึกษาเป็น พ.ศ.');
    return m.sequelize.transaction(async transaction => {
      const principal = await actor(claims,transaction);
      await m.sequelize.query('SELECT pg_advisory_xact_lock(hashtextextended(:key,0))', { replacements:{key:`f06-groups-${year}`},transaction });
      const existing = await m.CoopActivityGroup.findAll({where:{academic_year:year},order:[['display_order','ASC'],['id','ASC']],transaction});
      const initialized = existing.length || await m.CoopActivityGroupHistory.findOne({where:{snapshot:{academic_year:year}},attributes:['id'],transaction});
      if (initialized) { await actor(claims,transaction); return {groups:existing.map(groupProject)}; }
      const groups = [];
      for (const level of [4,3]) {
        const cohort = year - (level === 4 ? 3 : 2);
        let group = await m.CoopActivityGroup.findOne({where:{academic_year:year,cohort_year:cohort,year_level:level},transaction,lock:transaction.LOCK.UPDATE});
        if (!group) {
          group = await m.CoopActivityGroup.create({academic_year:year,cohort_year:cohort,year_level:level,
            display_name:`นักศึกษาปี ${level} (รหัส ${String(cohort).slice(-2)})`,display_order:level === 4 ? 0 : 1,header_tone:level === 4 ? 'yellow' : 'blue'}, {transaction});
          await m.CoopActivityGroupHistory.create({group_id:group.id,version:group.version,action:'created',
            staff_id:principal.role === 'department_staff' ? principal.id : null,admin_id:principal.role === 'super_admin' ? principal.id : null,
            actor_name:[principal.first_name,principal.last_name].filter(Boolean).join(' '),reason:'สร้างกลุ่มประจำปีอัตโนมัติ',snapshot:groupProject(group),created_at:new Date()}, {transaction});
        }
        groups.push(groupProject(group));
      }
      await actor(claims,transaction); return {groups};
    });
  }
  async function history(query = {}) {
    await schema(); r.body(query,['academic_year']);
    const where = query.academic_year === 'legacy' ? {snapshot:{academic_year:null}} : query.academic_year ? {snapshot:{academic_year:r.academicYear(Number(query.academic_year))}} : {};
    return {history:(await m.CoopActivityHistory.findAll({where,order:[['created_at','DESC'],['id','DESC']],limit:100})).map(row=>row.toJSON())};
  }
  async function removeGroup(claims, id, input) {
    await schema(); r.uuid(id); r.body(input,['version']); const expected=r.version(input.version);
    return m.sequelize.transaction(async transaction=>{
      const principal=await actor(claims,transaction);
      const located=await m.CoopActivityGroup.findByPk(id,{attributes:['academic_year'],transaction});
      if (!located) r.fail(404,'GROUP_NOT_FOUND','ไม่พบกลุ่มนักศึกษา');
      await m.sequelize.query('SELECT pg_advisory_xact_lock(hashtextextended(:key,0))',{replacements:{key:`f06-groups-${located.academic_year}`},transaction});
      const row=await m.CoopActivityGroup.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE});
      if (!row) r.fail(404,'GROUP_NOT_FOUND','ไม่พบกลุ่มนักศึกษา');
      if (row.version!==expected) r.fail(409,'STALE_GROUP','กลุ่มเปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนลบ');
      if (row.version>=2147483647) r.fail(409,'GROUP_VERSION_LIMIT','เวอร์ชันกลุ่มถึงขีดจำกัด ไม่สามารถบันทึกประวัติการลบได้');
      await assertNoReferences('coop_activity_groups',row,transaction);
      const columns = await m.sequelize.query(`SELECT 1 FROM public.coop_activities WHERE schedule_presentation->'column_ids' @> CAST(:ids AS jsonb) LIMIT 1`,{replacements:{ids:JSON.stringify([id.toLowerCase()])},type:QueryTypes.SELECT,transaction});
      if (columns.length)
        r.fail(409,'GROUP_REFERENCED','ลบกลุ่มไม่ได้ เนื่องจากมีกิจกรรมอ้างอิงคอลัมน์นี้ กรุณาแก้กลุ่มเป้าหมายของกิจกรรมก่อน');
      await m.CoopActivityGroupHistory.create({group_id:row.id,version:row.version+1,action:'deleted',
        staff_id:principal.role==='department_staff' ? principal.id : null,admin_id:principal.role==='super_admin' ? principal.id : null,
        actor_name:[principal.first_name,principal.last_name].filter(Boolean).join(' '),reason:'ลบกลุ่มปฏิทิน',snapshot:groupProject(row),created_at:new Date()}, {transaction});
      await row.destroy({transaction}); await actor(claims,transaction); return {deleted:true,id,academic_year:row.academic_year};
    });
  }
  async function remove(claims, id, input) {
    await schema(); r.uuid(id); r.body(input,['version']); const expected = r.version(input.version);
    return m.sequelize.transaction(async transaction => {
      const principal = await actor(claims,transaction);
      const row = await m.CoopActivity.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE});
      if (!row) r.fail(404,'ACTIVITY_NOT_FOUND','ไม่พบกิจกรรม');
      if (row.version !== expected) r.fail(409,'STALE_ACTIVITY','ข้อมูลเปลี่ยนแล้ว กรุณาโหลดกิจกรรมล่าสุดก่อนลบ');
      if (row.version >= 2147483647) r.fail(409,'ACTIVITY_VERSION_LIMIT','เวอร์ชันกิจกรรมถึงขีดจำกัด ไม่สามารถบันทึกประวัติการลบได้');
      await assertNoReferences('coop_activities',row,transaction);
      await row.reload({include:[targets()],transaction});
      // History retains the original UUID and full publication/target snapshot after hard delete.
      await m.CoopActivityHistory.create({activity_id:row.id,version:row.version+1,action:'deleted',
        staff_id:principal.role === 'department_staff' ? principal.id : null,admin_id:principal.role === 'super_admin' ? principal.id : null,
        actor_name:[principal.first_name,principal.last_name].filter(Boolean).join(' '),reason:'ลบกิจกรรม',snapshot:{...project(row,true),creation_key:row.creation_key}}, {transaction});
      await m.CoopActivityTarget.destroy({where:{activity_id:row.id},transaction});
      await row.destroy({transaction}); await actor(claims,transaction); return {deleted:true,id};
    });
  }
  async function assertNoReferences(table,row,transaction) {
      const group = table === 'coop_activity_groups', quote = name => m.sequelize.getQueryInterface().queryGenerator.quoteIdentifier(name);
      // Inspect every incoming FK, including custom CASCADE/SET NULL, before removing owned links.
      const refs = await m.sequelize.query(`SELECT n.nspname AS schema,c.relname AS table,k.convalidated,c.relrowsecurity,
        ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY x(num,ord) JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=x.num ORDER BY ord) AS fields,
        ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY x(num,ord) JOIN pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=x.num ORDER BY ord) AS parent_fields
        FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE k.contype='f' AND k.confrelid=to_regclass(:table)`, {replacements:{table:`public.${table}`},type:QueryTypes.SELECT,transaction});
      for (const ref of refs) {
        if (ref.schema === 'public' && ref.table === 'coop_activity_history') r.fail(503,'F06_ACTIVATION_REQUIRED','ยังไม่เปิดใช้การลบกิจกรรม กรุณาให้ผู้ดูแลใช้ SQL Migration F06 ก่อน');
        if (ref.schema === 'public' && ref.table === 'coop_activity_group_history') r.fail(503,'F06_GROUP_ACTIVATION_REQUIRED','ยังไม่เปิดใช้การลบกลุ่ม กรุณาให้ผู้ดูแลใช้ SQL Migration F06 กลุ่มปฏิทินก่อน');
        if (!group && ref.schema === 'public' && ref.table === 'coop_activity_targets' && JSON.stringify(ref.fields) === '["activity_id","academic_year"]' && JSON.stringify(ref.parent_fields) === '["id","academic_year"]' && ref.convalidated && !ref.relrowsecurity) continue;
        if (!ref.convalidated || ref.relrowsecurity || ref.parent_fields.some(field=>row.get(field) === undefined)) r.fail(409,'ACTIVITY_DELETE_UNVERIFIED','ยังตรวจสอบข้อมูลอ้างอิงเพื่อการลบไม่ได้ กรุณาติดต่อผู้ดูแล');
        const replacements = {};
        const condition = ref.fields.map((field,index)=>{replacements[`v${index}`]=row.get(ref.parent_fields[index]); return `${quote(field)} = :v${index}`;}).join(' AND ');
        const linked = await m.sequelize.query(`SELECT 1 FROM ${quote(ref.schema)}.${quote(ref.table)} WHERE ${condition} LIMIT 1`,{replacements,type:QueryTypes.SELECT,transaction});
        if (linked.length) r.fail(409,group ? 'GROUP_REFERENCED' : 'ACTIVITY_REFERENCED',group ? 'ลบกลุ่มไม่ได้ เนื่องจากมีกิจกรรมหรือข้อมูลสำคัญอ้างอิง กรุณาจัดการกลุ่มเป้าหมายของกิจกรรมก่อน' : 'ลบไม่ได้ เนื่องจากมีข้อมูลอ้างอิงที่ต้องรักษา กรุณาใช้การยกเลิกกิจกรรมแทน');
      }
  }
  async function create(staffId, input) {
    await schema(); const values = r.activityInput(input), key = r.uuid(input.creation_key);
    return m.sequelize.transaction(async transaction => {
      const staff = await actor(staffId,transaction);
      // Serialize retries across actors before checking the durable idempotency record.
      await m.sequelize.query('SELECT pg_advisory_xact_lock(hashtextextended(:key,0))', { replacements: { key }, transaction });
      const existing = await m.CoopActivity.findOne({ where: { creation_key: key }, transaction });
      if (!existing && await m.CoopActivityHistory.findOne({where:{action:'deleted',snapshot:{creation_key:key}},attributes:['id'],transaction}))
        r.fail(409,'ACTIVITY_ALREADY_DELETED','กิจกรรมจากคำขอบันทึกนี้ถูกลบแล้ว กรุณาล้างฟอร์มก่อนสร้างกิจกรรมใหม่');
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
  return { list, detail, create, update, schedule, saveGroup, automaticGroups, remove, history, removeGroup };
}
module.exports = { createCoopActivityService };
