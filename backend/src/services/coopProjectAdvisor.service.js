const { Op, literal } = require("sequelize");
const { WorkflowError, uuid } = require("../validators/roleWorkflow.validator");
const { assertAccountAccess } = require("./adminAccountAccess.service");
const { teacherPage } = require('./teacherSearch.service');
const TEACHER_FIELDS = ["id", "academic_title", "first_name", "last_name"];
const REQUEST_STATUS_FIELDS = ["id", "version", "status", "requested_advisor_teacher_id", "requested_at", "confirmed_at", "rejected_at", "rejection_reason"];
const safeTeacher = teacher => teacher ? { id: teacher.id, name: `${teacher.academic_title || ""}${teacher.first_name} ${teacher.last_name}`.trim() } : null;

function createCoopProjectAdvisorService(m) {
  const R = m.CoopProjectAdvisorRequest;
  const lifecycle = require('./coopAdvising.service').createCoopAdvisingService(m);
  async function student(id, attributes, transaction) {
    uuid(id);
    const owner = await m.Student.findByPk(id, { attributes, transaction });
    if (!owner) throw new WorkflowError("Student was not found", 404);
    if (owner.track !== "co_op") throw new WorkflowError("Co-op student authorization is required", 403);
    return owner;
  }
  async function teacher(id, transaction) {
    uuid(id);
    const actor = await m.Teacher.findOne({ where: { id, status: "active" }, attributes: ["id"], transaction, ...(transaction ? { lock: transaction.LOCK.SHARE } : {}) });
    if (!actor) throw new WorkflowError("Active Teacher authorization is required", 403);
    return actor;
  }
  async function teacherAccess(id, transaction) {
    try { await assertAccountAccess(m, "teacher", id, { transaction }); return true; }
    catch (error) { if (error.code === "ACCOUNT_UNAUTHORIZED") return false; throw error; }
  }
  async function directory(studentId) {
    await student(studentId, ["id", "track"]);
    const teachers = await m.Teacher.findAll({ where: { status: "active" }, attributes: TEACHER_FIELDS, order: [["first_name", "ASC"], ["last_name", "ASC"], ["id", "ASC"]] });
    const accessible = await Promise.all(teachers.map(actor => teacherAccess(actor.id)));
    return { success: true, teachers: teachers.filter((actor, index) => accessible[index]) };
  }
  async function read(studentId, transaction) {
    if (!transaction) return m.sequelize.transaction(async transaction => {
      // One snapshot avoids mixing a pre-accept request with a post-accept advisor.
      await m.sequelize.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY", { transaction });
      return read(studentId, transaction);
    });
    const owner = await student(studentId, ["id", "track", "coop_advisor_teacher_id"], transaction);
    const scope = { student_id: owner.id, assignment_type: 'project_advisor' };
    const fields = { attributes: REQUEST_STATUS_FIELDS,
      include: [{ model: m.Teacher, as: "requestedTeacher", attributes: TEACHER_FIELDS }], transaction };
    // A pending replacement is not the effective Advisor and must not hide S08.
    const effective = owner.coop_advisor_teacher_id ? await R.findOne({ ...fields,
      where: { ...scope, status: 'confirmed', requested_advisor_teacher_id: owner.coop_advisor_teacher_id },
      order: [['requested_at', 'DESC'], ['id', 'DESC']],
    }) : null;
    // A legacy pointer without its matching confirmed request cannot authorize S08.
    // When there is no pointer, never promote a detached confirmed row either.
    const request = owner.coop_advisor_teacher_id ? effective : await R.findOne({ ...fields,
      where: { ...scope, status: { [Op.in]: ['pending', 'rejected'] } },
      order: [[literal("CASE WHEN \"CoopProjectAdvisorRequest\".status = 'pending' THEN 0 ELSE 1 END"), 'ASC'], ['requested_at', 'DESC'], ['id', 'DESC']],
    });
    const confirmed = owner.coop_advisor_teacher_id ? await m.Teacher.findByPk(owner.coop_advisor_teacher_id, { attributes: TEACHER_FIELDS, transaction }) : null;
    return { advisor_request: request ? { id: request.id, version: request.version, status: request.status, teacher: safeTeacher(request.requestedTeacher), requested_at: request.requested_at, confirmed_at: request.confirmed_at, rejected_at: request.rejected_at, rejection_reason: request.rejection_reason } : { id: null, status: confirmed ? "confirmed" : "none", teacher: null }, confirmed_advisor: safeTeacher(confirmed) };
  }
  async function select(studentId, body, claims) {
    return lifecycle.selectStudentProjectAdvisor({ role: 'student', claims }, studentId, body, transaction => read(studentId, transaction));
  }
  async function list(teacherId, query = {}) {
    await teacher(teacherId);
    const status = query?.status ?? "all";
    if (!["all", "pending", "confirmed", "rejected"].includes(status)) throw new WorkflowError("Invalid current advisor request status");
    const result = await teacherPage(m, 'advisor', teacherId, { ...query, status }, (ids, transaction) => hydrate(teacherId, ids, transaction));
    return query.metadata === '1' ? result : result.rows;
  }
  async function hydrate(teacherId, ids, transaction) {
      const requests = await R.findAll({ where: { id: { [Op.in]: ids }, requested_advisor_teacher_id: teacherId, assignment_type: 'project_advisor' }, include: [{ model: m.Student, as: "student", attributes: ["id", "student_id", "first_name", "last_name", "major"] }, { model: m.CoopAcademicPeriod, as: 'academicPeriod' }], order: [["requested_at", "ASC"], ["id", "ASC"]], transaction });
      const projects = await m.CoopProject.findAll({ where: { student_id: { [Op.in]: requests.map(r => r.student_id) } }, attributes: ["student_id", "topic"], transaction });
      return requests.map(r => ({ id: r.id, version: r.version, status: r.status, requested_at: r.requested_at, confirmed_at: r.confirmed_at, rejected_at: r.rejected_at, superseded_at: r.superseded_at, rejection_reason: r.rejection_reason, student: r.student.toJSON(), topic: projects.find(p => p.student_id === r.student_id)?.topic || "", academicPeriod: r.academicPeriod?.toJSON() || null }));
  }
  async function detail(teacherId, requestId) {
    uuid(requestId); await teacher(teacherId);
    const [row] = await hydrate(teacherId, [requestId]);
    if (!row) throw new WorkflowError('Advisor request was not found', 404);
    return row;
  }
  async function decide(teacherId, requestId, decision, body, claims) {
    uuid(teacherId); uuid(requestId);
    if (!['accept','reject'].includes(decision) || !claims || claims.id !== teacherId) throw new WorkflowError('Teacher session is required', 403);
    const result = await lifecycle.mutate({ role: claims.role, claims }, requestId, decision, body, { compatibilityTeacherId: teacherId });
    return { id: result.id, status: result.status };
  }
  return { read, select, directory, list, detail, decide };
}
module.exports = { createCoopProjectAdvisorService };
