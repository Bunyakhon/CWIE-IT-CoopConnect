const { Op } = require('sequelize');
const { WorkflowError, object, uuid } = require('../validators/roleWorkflow.validator');
const { createAcademicService } = require('./coopAcademic.service');
const { prerequisiteInclude } = require('./coopPrerequisites');
const { reviewReadOptions, normalizeReview } = require('./coopRequestReview.compat');
// Deployed grant key retained solely for scoped read access, never decisions.
const READ_PERMISSION = 'coop_eligibility.review';
const plain = row => row?.toJSON ? row.toJSON() : row;
function createEligibilityReviewService(m) {
  const academic = createAcademicService(m);
  const fail = (message, status = 409) => { throw new WorkflowError(message, status); };
  async function authorize(claims, transaction) {
    const staff = await require('./coopWorkspaceAccess').resolveStaffActor(m, claims, transaction, true);
    return { staff, programs: ['IT', 'INE'].filter(program => require('./permissionPolicy').hasPermission(staff.permissions, `coop-prerequisite-catalog.${program}.manage`)) };
  }
  async function ready(transaction) {
    const [[r]] = await m.sequelize.query("SELECT to_regclass('public.coop_request_eligibility_reviews') IS NOT NULL AS ready", { transaction });
    if (!r.ready) fail('ประวัติ C04 ยังไม่พร้อม กรุณาติดต่อผู้ดูแล', 503);
  }
  function scope(actor, student) { if (!actor.programs.includes(student.major)) fail('คำร้องอยู่นอกสาขาที่ได้รับสิทธิ์ C04 Review', 403); }
  function result(row, events) {
    const history = events.map(e => ({ ...plain(e), actor_role: 'department_staff' })), last = history.at(-1);
    const stale = !!last && (last.academic_revision !== row.academic.revision || last.criteria_revision !== row.academic.criteria_snapshot?.revision);
    return { request: row, history, review_revision: last?.revision ?? 0,
      review_status: stale ? 'review_needed' : last?.decision === 'verify' ? 'staff_verified' : last?.decision === 'return' ? 'returned' : 'unreviewed',
      read_only: true };
  }
  async function detailIn(actor, request, transaction) {
    scope(actor, request.student);
    const row = (await academic.attach([request], { history: true, transaction }))[0];
    if (row.academic.criteria_snapshot && !actor.programs.includes(row.academic.criteria_snapshot.program)) fail('Snapshot อยู่นอกสาขาที่ได้รับสิทธิ์', 403);
    const events = await m.CoopRequestEligibilityReview.findAll({ where: { coop_request_id: row.id }, order: [['revision', 'ASC']], transaction });
    const reviews = await m.CoopRequestReview.findAll({ where: { coop_request_id: row.id },
      ...reviewReadOptions(m), order: [['created_at', 'ASC'], ['id', 'ASC']], transaction });
    return { ...result(row, events), request_history: reviews.map(normalizeReview) };
  }
  const include = () => [{ model: m.Student, as: 'student', attributes: ['id', 'student_id', 'first_name', 'last_name', 'major'] }, prerequisiteInclude(m)];
  async function detail(claims, id) {
    uuid(id);
    return m.sequelize.transaction({ isolationLevel: 'REPEATABLE READ' }, async transaction => {
      await ready(transaction); const actor = await authorize(claims, transaction);
      const request = await m.CoopRequest.findByPk(id, { include: include(), transaction });
      if (!request) fail('ไม่พบคำร้อง', 404);
      return detailIn(actor, request, transaction);
    });
  }
  async function list(claims, query) {
    object(query, ['program', 'academic_year', 'evaluation', 'review_status', 'search', 'page']);
    const page = Number(query.page || 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) fail('เลขหน้าไม่ถูกต้อง', 400);
    if (query.academic_year && !/^[0-9]{1,4}$/.test(query.academic_year)) fail('ปีไม่ถูกต้อง', 400);
    if (query.search && (typeof query.search !== 'string' || query.search.length > 100)) fail('คำค้นไม่ถูกต้อง', 400);
    if (query.evaluation && !['eligible', 'ineligible', 'pending_grades', 'incomplete', 'configuration_required'].includes(query.evaluation)) fail('ผลคุณสมบัติไม่ถูกต้อง', 400);
    if (query.review_status && !['unreviewed', 'staff_verified', 'returned', 'review_needed'].includes(query.review_status)) fail('สถานะตรวจไม่ถูกต้อง', 400);
    return m.sequelize.transaction({ isolationLevel: 'REPEATABLE READ' }, async transaction => {
      await ready(transaction); const actor = await authorize(claims, transaction);
      if (query.program && !actor.programs.includes(query.program)) fail('ไม่มีสิทธิ์สาขานี้', 403);
      const studentWhere = { major: { [Op.in]: query.program ? [query.program] : actor.programs } };
      if (query.search) { const pattern = `%${query.search.replace(/[\\%_]/g, '\\$&')}%`;
        studentWhere[Op.or] = ['student_id', 'first_name', 'last_name'].map(key => ({ [key]: { [Op.iLike]: pattern } })); }
      // Filter derived results server-side without persisting a second eligibility truth.
      const requests = await m.CoopRequest.findAll({ include: [
        { model: m.Student, as: 'student', attributes: ['id', 'student_id', 'first_name', 'last_name', 'major'], required: true, where: studentWhere },
        { model: m.CoopAcademicPeriod, as: 'academicPeriod', ...(query.academic_year ? { required: true, where: { academic_year: Number(query.academic_year) } } : {}) },
        prerequisiteInclude(m)], order: [['submitted_at', 'DESC'], ['id', 'ASC']], transaction });
      const rows = [], evaluated = await academic.attach(requests, { transaction });
      const events = evaluated.length ? await m.CoopRequestEligibilityReview.findAll({ where: { coop_request_id: { [Op.in]: evaluated.map(r => r.id) } }, order: [['revision', 'ASC']], transaction }) : [];
      for (const request of evaluated) {
        if (request.academic.criteria_snapshot && !actor.programs.includes(request.academic.criteria_snapshot.program)) continue;
        const row = result(request, events.filter(e => e.coop_request_id === request.id));
        if (query.evaluation && row.request.academic.eligibility.status !== query.evaluation || query.review_status && row.review_status !== query.review_status) continue;
        rows.push({ id: request.id, status: request.status, student: request.student, academic_year: request.academicPeriod?.academic_year ?? null,
          eligibility: row.request.academic.eligibility, review_status: row.review_status });
      }
      const years = await m.CoopAcademicPeriod.findAll({ attributes: ['academic_year'], order: [['academic_year', 'DESC']], transaction });
      return { rows: rows.slice((page - 1) * 20, page * 20), total: rows.length, page, page_size: 20,
        programs: actor.programs, years: [...new Set(years.map(y => y.academic_year))] };
    });
  }
  return { list, detail };
}
module.exports = { createEligibilityReviewService };
