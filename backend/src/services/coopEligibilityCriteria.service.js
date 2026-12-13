// Shared criteria management. S05 uses an immutable copy of the selected annual set.
const { randomUUID } = require('node:crypto');
const { WorkflowError, object, uuid } = require('../validators/roleWorkflow.validator');
const { GRADE_OPTIONS, MINIMUM_GRADE_OPTIONS, DEFAULT_MINIMUM_GRADE } = require('./coopPrerequisites');
const { courseValues, PROGRAMS } = require('./coopPrerequisiteCatalog.service');
const { createAuditService } = require('./audit.service');
const p = require('./superAdmin.policy');

const { hundredths, evaluateCourseGrade, evaluateEligibility } = require('./coopAcademic.rules');
const { Op } = require('sequelize');
const adminPermission = program => `coop-prerequisite-catalog.${program}.manage`;
const plain = row => row?.toJSON ? row.toJSON() : row;
const fail = (message, status = 409, code) => { throw Object.assign(new WorkflowError(message, status), code ? { code } : {}); };
function year(value) { if (!Number.isInteger(value) || value < 1 || value > 9999) fail('ปีการศึกษาต้องเป็นจำนวนเต็ม 1–9999', 400); return value; }
function decimal(value) {
  if (!['string', 'number'].includes(typeof value) || !/^(?:[0-3](?:\.[0-9]{1,2})?|4(?:\.0{1,2})?)$/.test(String(value))) fail('GPAX ต้องอยู่ระหว่าง 0.00–4.00 ทศนิยมไม่เกิน 2 ตำแหน่ง', 400);
  return Number(value).toFixed(2);
}
// Integer hundredths preserve strict > at the boundary without floating point rounding.
function meetsGpax(gpax, criteria) { return hundredths(decimal(gpax)) > hundredths(decimal(criteria.gpax_threshold)); }
function minimumGrade(value) {
  if (!MINIMUM_GRADE_OPTIONS.includes(value)) fail('เกรดขั้นต่ำต้องเป็น A, B+, B, C+ หรือ C และต้องไม่ต่ำกว่า C', 400);
  return value;
}
// Compatibility helper delegates to the shared evaluation rule.
function courseGradeResult(status, grade, threshold = DEFAULT_MINIMUM_GRADE) {
  minimumGrade(threshold);
  if (!['passed', 'studying', 'failed', 'unselected'].includes(status)) fail('สถานะรายวิชาไม่ถูกต้อง', 400);
  if (status === 'studying' || status === 'unselected') return 'pending_grade';
  if (!GRADE_OPTIONS.includes(grade)) fail('ผลการเรียนไม่อยู่ในตัวเลือกเดิม', 400);
  return evaluateCourseGrade(status, grade, threshold);
}
function createCriteriaService(m, role = 'department_staff') {
  const audit = createAuditService(m);
  async function authorize(claims, transaction) {
    const actor = await require('./coopWorkspaceAccess').resolveStaffActor(m, claims, transaction, true);
    if (role === 'super_admin' && actor.role !== 'super_admin') fail('ไม่มีสิทธิ์จัดการเกณฑ์', 403);
    return { ...actor, programs: PROGRAMS.filter(v => require('./permissionPolicy').hasPermission(actor.permissions, adminPermission(v))),
      can_configure_period: actor.role === 'super_admin' && p.allowed(actor.record, 'settings.write') };
  }
  function scope(actor, program) { if (!PROGRAMS.includes(program) || !actor.programs.includes(program)) fail('ไม่มีสิทธิ์จัดการเกณฑ์ของสาขานี้', 403); }
  async function ready(transaction) {
    const [[r]] = await m.sequelize.query("SELECT to_regclass('public.coop_eligibility_criteria_sets') IS NOT NULL AS ready", { transaction });
    if (!r.ready) fail('C04 ยังรอเปิดใช้ Schema โดยผู้ดูแล', 503);
  }
  async function run(claims, action) {
    return m.sequelize.transaction(async transaction => {
      await ready(transaction); const actor = await authorize(claims, transaction);
      const result = await action(actor, transaction);
      await authorize(claims, transaction);
      return result;
    });
  }
  async function record(actor, operation, resource, before, after, transaction) {
    const resourceType = operation.includes('COURSE') ? 'coop_catalog_course' : 'coop_criteria_set';
    await audit.write(actor.role === 'super_admin' ? 'admin' : 'staff_account', {
      actor, action: 'C04_CATALOG_CHANGE', resource: { type: resourceType, id: resource }, department: actor.department,
      requestId: randomUUID(), result: 'SUCCESS', reason: 'STAFF_REQUEST', changes: { operation, resource_type: resourceType, before, after },
    }, transaction);
  }
  async function lockedSet(actor, id, expected, transaction) {
    uuid(id);
    const reference = await m.CoopEligibilityCriteriaSet.findByPk(id, { attributes: ['program'], transaction });
    if (!reference) fail('ไม่พบชุดเกณฑ์', 404);
    scope(actor, reference.program);
    await m.CoopPrerequisiteCatalogProgram.findByPk(reference.program, { transaction, lock: transaction.LOCK.UPDATE });
    const row = await m.CoopEligibilityCriteriaSet.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!row) fail('ไม่พบชุดเกณฑ์', 404);
    scope(actor, row.program);
    if (row.archived_at) fail('ชุดเกณฑ์นี้เก็บถาวรแล้ว ไม่สามารถแก้ไขได้', 409, 'C04_ARCHIVED_SET');
    if (!Number.isInteger(expected) || expected !== row.revision || row.revision >= 2147483647) fail('ข้อมูลถูกแก้ไขหลังจากเปิดร่าง กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบก่อนบันทึก', 409, 'C04_STALE_REVISION');
    return row;
  }
  async function uniqueYear(program, academicYear, transaction, exceptId) {
    const other = await m.CoopEligibilityCriteriaSet.findOne({ where: { program, academic_year: academicYear, archived_at: null,
      ...(exceptId ? { id: { [Op.ne]: exceptId } } : {}) }, transaction });
    if (other) fail('มีชุดเกณฑ์ของหลักสูตรและปีนี้แล้ว กรุณาจัดการชุดเดิม หรือเก็บชุดเดิมถาวรก่อนสร้างใหม่', 409, 'C04_DUPLICATE_SET');
  }
  async function setCourses(set, transaction) {
    return m.CoopPrerequisiteCatalogCourse.findAll({ where: { criteria_set_id: set.id, program: set.program, is_active: true, archived_at: null }, transaction });
  }
  function complete(set, courses) {
    return evaluateEligibility({ id: set.id, revision: set.revision, program: set.program, academic_year: set.academic_year,
      threshold: set.gpax_threshold, operator: set.gpax_operator, gpax: null, courses: courses.map(plain) }).status !== 'configuration_required';
  }
  async function assertComplete(set, transaction) {
    if (!complete(set, await setCourses(set, transaction))) fail('ชุดเกณฑ์ที่เปิดใช้งานต้องมี GPAX และรายวิชาที่เปิดใช้งานพร้อมเกรดขั้นต่ำครบ กรุณาปิดชุดก่อนแก้ไขให้ไม่สมบูรณ์', 409, 'C04_INCOMPLETE_SET');
  }
  async function opening(actor, transaction) {
    const setting = await m.SystemSetting.findByPk('coop.request_period', { transaction, lock: transaction.LOCK.SHARE });
    const id = setting?.value?.academic_period_id;
    const period = id && await m.CoopAcademicPeriod.findByPk(id, { transaction, lock: transaction.LOCK.SHARE });
    if (!period) return { period: null, state: id ? 'missing_period' : 'closed', programs: [], can_configure: !!actor.can_configure_period };
    const readiness = [];
    for (const program of actor.programs) {
      const set = await m.CoopEligibilityCriteriaSet.findOne({ where: { program, academic_year: period.academic_year, is_active: true, archived_at: null }, transaction });
      readiness.push({ program, state: !set ? 'missing_criteria' : complete(set, await setCourses(set, transaction)) ? 'ready' : 'incomplete' });
    }
    return { period: { academic_year: period.academic_year, semester: period.semester }, state: 'open', programs: readiness, can_configure: !!actor.can_configure_period };
  }
  const capabilities = claims => run(claims, actor => ({ programs: actor.programs, grade_options: MINIMUM_GRADE_OPTIONS, default_minimum_grade: DEFAULT_MINIMUM_GRADE }));
  const list = (claims, program) => run(claims, async (actor, transaction) => {
    scope(actor, program);
    // Same parent as writers: counts, set state and opening readiness form one consistent read.
    await m.CoopPrerequisiteCatalogProgram.findAll({ where: { program: { [Op.in]: actor.programs } }, order: [['program', 'ASC']], transaction, lock: transaction.LOCK.SHARE });
    const sets = await m.CoopEligibilityCriteriaSet.findAll({ where: { program }, order: [['academic_year', 'DESC'], ['createdAt', 'DESC']], transaction });
    const courses = sets.length ? await m.CoopPrerequisiteCatalogCourse.findAll({ where: { criteria_set_id: { [Op.in]: sets.map(s => s.id) }, program }, attributes: ['criteria_set_id', 'is_active', 'archived_at'], transaction }) : [];
    return { sets: sets.map(set => ({ ...plain(set), course_count: courses.filter(c => c.criteria_set_id === set.id).length,
      active_course_count: courses.filter(c => c.criteria_set_id === set.id && c.is_active && !c.archived_at).length })), request_period: await opening(actor, transaction) };
  });
  const detail = (claims, id) => run(claims, async (actor, transaction) => {
    uuid(id);
    const set = await m.CoopEligibilityCriteriaSet.findByPk(id, { transaction, lock: transaction.LOCK.SHARE });
    if (!set) fail('ไม่พบชุดเกณฑ์', 404); scope(actor, set.program);
    return { set, courses: await m.CoopPrerequisiteCatalogCourse.findAll({ where: { criteria_set_id: id }, order: [['display_order', 'ASC'], ['course_code', 'ASC']], transaction }) };
  });
  const create = (claims, body) => {
    object(body, ['program', 'academic_year', 'copy_from', 'copy_revision']); year(body.academic_year);
    return run(claims, async (actor, transaction) => {
      scope(actor, body.program);
      // Reuse the existing program row as lock parent, including concurrent first set creation.
      const parent = await m.CoopPrerequisiteCatalogProgram.findByPk(body.program, { transaction, lock: transaction.LOCK.UPDATE });
      if (!parent) fail('Catalog สาขายังไม่พร้อม', 503);
      await uniqueYear(body.program, body.academic_year, transaction);
      let sources = [];
      if (body.copy_from) {
        if (body.copy_from !== 'legacy') {
          uuid(body.copy_from);
          const source = await m.CoopEligibilityCriteriaSet.findByPk(body.copy_from, { transaction, lock: transaction.LOCK.SHARE });
          if (!source || source.program !== body.program) fail('ชุดเกณฑ์ต้นทางอยู่นอกสาขาที่เลือก', 403);
          if (String(source.revision) !== String(body.copy_revision)) fail('ชุดต้นทางเปลี่ยนแล้ว กรุณาดูตัวอย่างใหม่', 409, 'C04_COPY_SOURCE_CHANGED');
        }
        else if (String(parent.revision) !== String(body.copy_revision)) fail('รายวิชาต้นทางเปลี่ยนแล้ว กรุณาดูตัวอย่างใหม่', 409, 'C04_COPY_SOURCE_CHANGED');
        sources = await m.CoopPrerequisiteCatalogCourse.findAll({ where: { program: body.program, criteria_set_id: body.copy_from === 'legacy' ? null : body.copy_from, archived_at: null }, transaction });
      }
      const set = await m.CoopEligibilityCriteriaSet.create({ program: body.program, academic_year: body.academic_year }, { transaction });
      const courses = await m.CoopPrerequisiteCatalogCourse.bulkCreate(sources.map(row => ({ ...courseValues(plain(row), false), criteria_set_id: set.id, program: set.program,
        minimum_grade: body.copy_from === 'legacy' ? DEFAULT_MINIMUM_GRADE : minimumGrade(row.minimum_grade),
        updated_by: actor.role === 'department_staff' ? actor.id : null })), { transaction, validate: true });
      await record(actor, 'CREATE_SET', set.id, null, { set: plain(set), courses: courses.map(plain) }, transaction);
      return { set };
    });
  };
  const update = (claims, id, body, archive = false) => {
    object(body, ['expected_revision', ...(archive ? [] : ['academic_year', 'gpax_threshold', 'is_active'])]);
    const values = {};
    if (Object.hasOwn(body, 'academic_year')) values.academic_year = year(body.academic_year);
    if (Object.hasOwn(body, 'gpax_threshold')) values.gpax_threshold = decimal(body.gpax_threshold);
    if (Object.hasOwn(body, 'is_active')) { if (typeof body.is_active !== 'boolean') fail('สถานะไม่ถูกต้อง', 400); values.is_active = body.is_active; }
    return run(claims, async (actor, transaction) => {
      const row = await lockedSet(actor, id, body.expected_revision, transaction), before = plain(row);
      if (!archive && values.academic_year !== undefined && values.academic_year !== row.academic_year) await uniqueYear(row.program, values.academic_year, transaction, row.id);
      if (!archive && (values.is_active ?? row.is_active)) {
        const active = await m.CoopEligibilityCriteriaSet.findOne({ where: { program: row.program, academic_year: values.academic_year ?? row.academic_year, is_active: true, id: { [Op.ne]: row.id } }, transaction });
        if (active) fail('มีชุดเกณฑ์อื่นเปิดใช้งานในปีนี้แล้ว กรุณาปิดชุดนั้นก่อน', 409, 'C04_ACTIVE_CONFLICT');
      }
      await row.update({ ...values, ...(archive ? { archived_at: new Date(), is_active: false } : {}), revision: row.revision + 1 }, { transaction });
      if (row.is_active) await assertComplete(row, transaction);
      await record(actor, archive ? 'ARCHIVE_SET' : 'UPDATE_SET', id, before, plain(row), transaction);
      return { set: row };
    });
  };
  const saveCourse = (claims, setId, courseId, body, archive = false) => {
    object(body, ['expected_revision', ...(archive ? [] : ['course_code', 'course_name', 'english_name', 'display_order', 'is_active', 'minimum_grade'])]);
    const values = archive ? { archived_at: new Date(), is_active: false } : courseValues(body, Boolean(courseId));
    if (Object.hasOwn(body, 'minimum_grade')) {
      values.minimum_grade = minimumGrade(body.minimum_grade);
    } else if (!courseId) values.minimum_grade = DEFAULT_MINIMUM_GRADE;
    return run(claims, async (actor, transaction) => {
      const set = await lockedSet(actor, setId, body.expected_revision, transaction);
      let row, before = null;
      if (courseId) {
        uuid(courseId); row = await m.CoopPrerequisiteCatalogCourse.findOne({ where: { id: courseId, criteria_set_id: set.id, program: set.program }, transaction, lock: transaction.LOCK.UPDATE });
        if (!row) fail('ไม่พบรายวิชาในชุดเกณฑ์และปีการศึกษานี้', 404);
        if (row.archived_at) fail('รายวิชานี้เก็บถาวรแล้ว', 409, 'C04_ARCHIVED_COURSE');
        before = plain(row);
        await row.update({ ...values, version: row.version + 1, updated_by: actor.role === 'department_staff' ? actor.id : null }, { transaction });
      } else row = await m.CoopPrerequisiteCatalogCourse.create({ ...values, program: set.program, criteria_set_id: set.id, updated_by: actor.role === 'department_staff' ? actor.id : null }, { transaction });
      if (set.is_active) await assertComplete(set, transaction);
      await set.update({ revision: set.revision + 1 }, { transaction });
      await record(actor, archive ? 'ARCHIVE_COURSE' : courseId ? 'UPDATE_COURSE' : 'CREATE_COURSE', row.id, before, { course: plain(row), set: plain(set) }, transaction);
      return { course: row, set };
    });
  };
  const preview = (claims, program, source) => run(claims, async (actor, transaction) => {
    scope(actor, program);
    const parent = await m.CoopPrerequisiteCatalogProgram.findByPk(program, { transaction, lock: transaction.LOCK.SHARE });
    let revision = parent?.revision;
    if (source !== 'legacy') {
      uuid(source);
      const set = await m.CoopEligibilityCriteriaSet.findByPk(source, { transaction });
      if (!set || set.program !== program) fail('ชุดต้นทางอยู่นอกสาขาที่ได้รับสิทธิ์', 403);
      revision = set.revision;
    }
    const courses = await m.CoopPrerequisiteCatalogCourse.findAll({ where: { program, criteria_set_id: source === 'legacy' ? null : source, archived_at: null },
      attributes: ['course_code', 'course_name', 'english_name', 'minimum_grade', 'is_active'], order: [['display_order', 'ASC'], ['course_code', 'ASC']], transaction });
    return { revision: String(revision), courses: courses.map(row => ({ ...plain(row), minimum_grade: source === 'legacy' ? DEFAULT_MINIMUM_GRADE : row.minimum_grade })) };
  });
  const history = (claims, id) => run(claims, async (actor, transaction) => {
    uuid(id);
    const set = await m.CoopEligibilityCriteriaSet.findByPk(id, { transaction, lock: transaction.LOCK.SHARE });
    if (!set) fail('ไม่พบชุดเกณฑ์', 404); scope(actor, set.program);
    const courseIds = (await m.CoopPrerequisiteCatalogCourse.findAll({ where: { criteria_set_id: id }, attributes: ['id'], transaction })).map(c => c.id);
    const ids = [id, ...courseIds];
    const staff = await m.StaffAccountAuditLog.findAll({ where: { action: 'C04_CATALOG_CHANGE', target_id: { [Op.in]: ids } },
      attributes: ['id', 'actor_id', 'actor_type', 'changes', 'createdAt'], order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: 100, transaction });
    const admin = await m.AdminAuditLog.findAll({ where: { action: 'C04_CATALOG_CHANGE', target_id: { [Op.in]: ids } },
      attributes: ['id', 'actor_id', 'changes', 'createdAt'], order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: 100, transaction });
    const events = [...staff.map(plain), ...admin.map(r => ({ ...plain(r), actor_type: 'super_admin' }))]
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt) || b.id.localeCompare(a.id)).slice(0, 100);
    const staffIds = events.filter(e => e.actor_type === 'department_staff').map(e => e.actor_id), adminIds = events.filter(e => e.actor_type === 'super_admin').map(e => e.actor_id);
    const people = staffIds.length ? await m.DepartmentStaff.findAll({ where: { id: { [Op.in]: staffIds } }, attributes: ['id', 'first_name', 'last_name'], transaction }) : [];
    const admins = adminIds.length ? await m.SuperAdmin.findAll({ where: { id: { [Op.in]: adminIds } }, attributes: ['id', 'first_name', 'last_name', 'teacher_id'], transaction }) : [];
    const teacherIds = admins.map(a => a.teacher_id).filter(Boolean);
    const teachers = teacherIds.length ? await m.Teacher.findAll({ where: { id: { [Op.in]: teacherIds } }, attributes: ['id', 'first_name', 'last_name'], transaction }) : [];
    return { events: events.map(({ actor_id, ...event }) => {
      const account = event.actor_type === 'department_staff' ? people.find(p => p.id === actor_id) : event.actor_type === 'super_admin' ? admins.find(p => p.id === actor_id) : null;
      const person = account?.teacher_id ? teachers.find(t => t.id === account.teacher_id) : account;
      return { ...event, actor_name: person ? [person.first_name, person.last_name].filter(Boolean).join(' ') || null : null };
    }), limit: 100 };
  });
  return { capabilities, list, detail, create, update, saveCourse, preview, history };
}
module.exports = { createCriteriaService, adminPermission, decimal, meetsGpax, courseGradeResult };
