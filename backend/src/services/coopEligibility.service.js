const { WorkflowError, uuid } = require('../validators/roleWorkflow.validator');
const { GRADE_OPTIONS, normalizePrerequisites, prerequisiteInclude, normalizeNewCourseGrade } = require('./coopPrerequisites');
const { evaluateEligibility } = require('./coopAcademic.rules');
function createEligibilityService(m) {
  async function ready(transaction) {
    const [[r]] = await m.sequelize.query("SELECT count(*)=2 AS ready FROM pg_attribute WHERE attrelid='public.coop_requests'::regclass AND NOT attisdropped AND NOT attnotnull AND ((attname='eligibility_criteria_snapshot' AND atttypid='jsonb'::regtype) OR (attname='eligibility_criteria_set_id' AND atttypid='uuid'::regtype))", { transaction });
    return r.ready;
  }
  async function catalog(student, periodId, transaction, academicYear) {
    if (!transaction) return m.sequelize.transaction({ isolationLevel: 'REPEATABLE READ' }, t => catalog(student, periodId, t, academicYear));
    const base = { periods: [], program: student.major, gpax: student.gpa, courses: [], saved_results: [], grade_options: GRADE_OPTIONS,
      revision: '', criteria: null, status: 'configuration_required', can_submit: false, submission_open: false, schema_ready: await ready(transaction) };
    if (!['IT', 'INE'].includes(student.major)) throw new WorkflowError('กรุณาตรวจสอบสาขาของนักศึกษา');
    // Explicit system configuration only: never infer a semester from dates or list order.
    const setting = await m.SystemSetting.findByPk('coop.request_period', { attributes: ['key','value','version'], transaction, lock: transaction.LOCK.SHARE });
    const configured = setting?.value?.academic_period_id;
    if (configured) uuid(configured, 'academic_period_id');
    const period = configured ? await m.CoopAcademicPeriod.findByPk(configured, { transaction, lock: transaction.LOCK.SHARE }) : null;
    if (periodId != null && periodId !== '') {
      uuid(periodId, 'academic_period_id');
      if (periodId !== period?.id) throw Object.assign(new WorkflowError('ภาคการศึกษาที่เปิดรับคำร้องเปลี่ยนแล้ว กรุณาโหลดเกณฑ์ใหม่', 409), { code: 'COOP_ACADEMIC_PERIOD_CHANGED' });
    }
    // All catalog mutations lock this parent first; resolve set and courses atomically.
    await m.CoopPrerequisiteCatalogProgram.findByPk(student.major, { transaction, lock: transaction.LOCK.SHARE });
    const active = await m.CoopEligibilityCriteriaSet.findAll({ where: { program: student.major, is_active: true, archived_at: null }, attributes: ['academic_year'], order: [['academic_year','ASC']], transaction });
    const years = [...new Set(active.map(set=>set.academic_year))];
    if (academicYear != null && (!/^[0-9]{1,4}$/.test(String(academicYear)) || Number(academicYear)<1)) throw new WorkflowError('ปีการศึกษาของเกณฑ์ไม่ถูกต้อง',400);
    // A configured period is authoritative for submission. Without one, a sole
    // active year is unambiguous; multiple years require an explicit selection.
    const selectedYear = academicYear != null ? Number(academicYear) : period?.academic_year ?? (years.length===1 ? years[0] : null);
    const submission_open = !!period && selectedYear===period.academic_year;
    Object.assign(base, { periods: period ? [period] : [], period, academic_period_id: period?.id ?? null, academic_year: selectedYear,
      criteria_academic_year: selectedYear, criteria_years: years, selection_required: selectedYear===null && years.length>1, submission_open,
      request_period_state: period ? 'open' : configured ? 'missing_period' : 'closed',
      submission_message: !period ? configured ? 'ภาคเปิดรับที่กำหนดไม่อยู่ในระบบ กรุณาติดต่อเจ้าหน้าที่' : 'ขณะนี้ปิดรับคำร้อง ยังดูเกณฑ์และตรวจคุณสมบัติเบื้องต้นได้'
        : !submission_open ? 'เกณฑ์ปีที่เลือกใช้ตรวจเบื้องต้นได้ แต่ไม่ตรงกับปีของภาคที่เปิดรับคำร้อง' : null });
    if (selectedYear===null) return { ...base, message: years.length ? 'กรุณาเลือกปีการศึกษาของเกณฑ์ที่ต้องการตรวจ' : 'ยังไม่มีชุดเกณฑ์ที่เปิดใช้งานสำหรับหลักสูตรนี้ กรุณาติดต่อเจ้าหน้าที่' };
    const set = await m.CoopEligibilityCriteriaSet.findOne({ where: { program: student.major, academic_year: selectedYear, is_active: true, archived_at: null }, transaction, lock: transaction.LOCK.SHARE });
    if (!set) return { ...base, message: 'ยังไม่มีชุดเกณฑ์ที่เปิดใช้งานตรงกับหลักสูตรและปีการศึกษานี้ กรุณาติดต่อเจ้าหน้าที่' };
    const courses = await m.CoopPrerequisiteCatalogCourse.findAll({ where: { criteria_set_id: set.id, program: student.major, is_active: true, archived_at: null },
      attributes: ['course_code', 'course_name', 'english_name', 'minimum_grade', 'display_order'], order: [['display_order', 'ASC'], ['course_code', 'ASC']], transaction });
    const criteria = { id: set.id, revision: set.revision, academic_year: selectedYear, program: student.major,
      threshold: set.gpax_threshold, operator: set.gpax_operator, gpax: student.gpa, courses: courses.map(c => c.toJSON()) };
    const saved = await verifiedResults(student, courses, transaction);
    const evaluation = evaluateEligibility(criteria, saved.map(c => ({ ...c, program: student.major })));
    return { ...base, courses, criteria, saved_results: saved, status: evaluation.status, can_submit: submission_open && evaluation.can_submit,
      ...(!courses.length ? { message: 'ชุดเกณฑ์นี้ยังไม่มีรายวิชาที่เปิดใช้งาน กรุณาติดต่อเจ้าหน้าที่' } : {}),
      revision: `${set.id}:${set.revision}` };
  }
  async function verifiedResults(student, courses, transaction) {
    if (!courses.length) return [];
    const academic = require('./coopAcademic.service').createAcademicService(m);
    const [[schema]] = await m.sequelize.query("SELECT to_regclass('public.coop_request_eligibility_reviews') IS NOT NULL AS ready", { transaction });
    if (!schema.ready || !await academic.ready(transaction)) return [];
    const events = await m.CoopRequestEligibilityReview.findAll({
      attributes: ['coop_request_id', 'revision', 'academic_revision', 'criteria_revision', 'decision'],
      include: [{ model: m.CoopRequest, as: 'request', attributes: ['id'], where: { student_id: student.id } }],
      order: [['revision', 'DESC']], transaction });
    const latest = new Map(); for (const event of events) if (!latest.has(event.coop_request_id)) latest.set(event.coop_request_id, event);
    const ids = [...latest].filter(([, e]) => e.decision === 'verify').map(([id]) => id);
    if (!ids.length) return [];
    const { Op } = require('sequelize');
    const requests = await m.CoopRequest.findAll({ where: { student_id: student.id, id: { [Op.in]: ids } },
      attributes: ['id', 'status', 'academic_period_id', 'eligibility_criteria_set_id', 'document_issued_at', 'started_at'],
      include: [prerequisiteInclude(m), { model: m.CoopAcademicPeriod, as: 'academicPeriod', attributes: ['academic_year'] }], transaction });
    const rows = await academic.attach(requests, { transaction }), values = new Map(), conflicts = new Set();
    for (const row of rows) {
      const event = latest.get(row.id), context = row.academic, snapshot = context.criteria_snapshot;
      if (!snapshot || context.eligibility.status === 'configuration_required' || snapshot.program !== student.major || snapshot.id !== row.eligibility_criteria_set_id || snapshot.academic_year !== row.academicPeriod?.academic_year
        || event.academic_revision !== context.revision || event.criteria_revision !== snapshot.revision) continue;
      for (const course of context.latest_courses) {
        if (course.program !== student.major || course.legacy_unconfirmed || !courses.some(c => c.course_code === course.course_code) || !['passed', 'failed'].includes(course.status)) continue;
        let grade; try { grade = normalizeNewCourseGrade(course.status, course.grade); } catch { continue; }
        const saved = { course_code: course.course_code, status: course.status, grade, source: 'verified_request' };
        const previous = values.get(course.course_code);
        if (previous && (previous.status !== saved.status || previous.grade !== saved.grade)) conflicts.add(course.course_code);
        values.set(course.course_code, saved);
      }
    }
    // Conflicting historical results need new input; request date is not a transcript date.
    return [...values.values()].filter(c => !conflicts.has(c.course_code));
  }
  function assertSavedResults(data, rows) {
    for (const saved of data.saved_results) {
      const actual = rows.find(c => c.course_code === saved.course_code);
      if (!actual || actual.status !== saved.status || actual.grade !== saved.grade) throw Object.assign(new WorkflowError('ผลการเรียนที่เคยตรวจยืนยันเปลี่ยนแล้ว กรุณาโหลดเกณฑ์ใหม่', 409), { code: 'COOP_ACADEMIC_RESULTS_CHANGED' });
    }
  }
  async function submission(student, body, transaction) {
    const data = await catalog(student, body.academic_period_id, transaction);
    if (!data.schema_ready) throw Object.assign(new WorkflowError('ระบบบันทึกเกณฑ์ยังไม่พร้อม กรุณาติดต่อเจ้าหน้าที่', 503), { code: 'C04_SCHEMA_REQUIRED' });
    if (!data.academic_period_id) throw Object.assign(new WorkflowError(data.submission_message || data.message || 'ยังไม่ได้กำหนดภาคการศึกษาที่เปิดรับคำร้อง', 409), { code: 'COOP_ACADEMIC_PERIOD_CHANGED' });
    if (!data.submission_open) throw Object.assign(new WorkflowError(data.submission_message || 'ขณะนี้ปิดรับคำร้อง',409), { code:'COOP_ACADEMIC_PERIOD_CHANGED' });
    if (body.academic_period_id !== data.academic_period_id) throw Object.assign(new WorkflowError('ภาคการศึกษาของคำร้องไม่ตรงกับที่เปิดรับ กรุณาโหลดเกณฑ์ใหม่', 409), { code: 'COOP_ACADEMIC_PERIOD_CHANGED' });
    assertEligible(evaluateEligibility(data.criteria, []), { configurationOnly: true });
    if (body.prerequisite_catalog_revision !== data.revision) throw Object.assign(new WorkflowError('เกณฑ์เปลี่ยนแล้ว กรุณาโหลดและตรวจสอบรายวิชาใหม่', 409), { code: 'COOP_PREREQUISITE_CATALOG_CHANGED' });
    const courses = normalizePrerequisites(student.major, body.prerequisite_courses, data.courses.map(c => [c.course_code, c.course_name, c.english_name]));
    assertSavedResults(data, courses);
    assertEligible(evaluateEligibility(data.criteria, courses), { submission: true });
    return { courses, periodId: data.academic_period_id, snapshot: data.criteria };
  }
  function assertEligible(evaluation, { configurationOnly = false, submission = false } = {}) {
    if (evaluation.status === 'eligible' || submission && evaluation.can_submit === true || configurationOnly && evaluation.status !== 'configuration_required') return;
    throw Object.assign(new WorkflowError(evaluation.status === 'configuration_required'
      ? 'ยังไม่มีเกณฑ์ที่พร้อมใช้งานสำหรับปีการศึกษาและสาขานี้ กรุณาติดต่อเจ้าหน้าที่'
      : evaluation.gpax?.status === 'failed' ? `GPAX ต้องมากกว่า ${evaluation.gpax.threshold}`
        : evaluation.gpax?.status === 'missing_invalid' ? 'ยังไม่มี GPAX ที่ถูกต้อง กรุณาตรวจสอบประวัตินักศึกษา'
          : evaluation.counts?.failed ? 'มีรายวิชาที่ไม่ผ่านเกรดขั้นต่ำ กรุณาตรวจสอบผลการเรียน'
            : evaluation.status === 'incomplete' ? 'กรุณาระบุผลการเรียนหรือสถานะของรายวิชาให้ครบและถูกต้อง'
              : 'ยังมีรายวิชารอผลการเรียน ต้องผ่านเกณฑ์ครบก่อนอนุมัติคำร้อง', 409),
    { code: 'C04_ELIGIBILITY_REQUIRED', eligibility: evaluation });
  }
  async function approval(request, student, transaction) {
    const snapshot = request.eligibility_criteria_snapshot;
    // No inferred criteria or backfill for requests created before C04.
    if (snapshot == null && request.eligibility_criteria_set_id == null) return { legacy: true };
    const period = request.academic_period_id && await m.CoopAcademicPeriod.findByPk(request.academic_period_id, { transaction, lock: transaction.LOCK.SHARE });
    if (!snapshot || snapshot.id !== request.eligibility_criteria_set_id || snapshot.program !== student.major
      || snapshot.academic_year !== period?.academic_year) {
      throw Object.assign(new WorkflowError('ขอบเขต Snapshot คุณสมบัติไม่ตรงกับคำร้อง กรุณาติดต่อเจ้าหน้าที่', 409), { code: 'C04_SNAPSHOT_SCOPE_INVALID' });
    }
    const courses = await m.CoopRequestPrerequisiteCourse.findAll({ where: { coop_request_id: request.id }, transaction });
    const [row] = await require('./coopAcademic.service').createAcademicService(m).attach([
      { ...request.toJSON(), prerequisite_courses: courses.map(c => c.toJSON()) },
    ], { transaction });
    assertEligible(row.academic.eligibility);
    return row.academic.eligibility;
  }
  return { ready, catalog, submission, approval, assertSavedResults };
}
module.exports = { createEligibilityService };
