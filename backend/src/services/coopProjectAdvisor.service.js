const { Op, literal } = require("sequelize");
const { WorkflowError, uuid, object, decisionPayload } = require("../validators/roleWorkflow.validator");
const { assertAccountAccess } = require("./adminAccountAccess.service");
const { teacherPage } = require('./teacherSearch.service');
const TEACHER_FIELDS = ["id", "academic_title", "first_name", "last_name"];
const safeTeacher = teacher => teacher ? { id: teacher.id, name: `${teacher.academic_title || ""}${teacher.first_name} ${teacher.last_name}`.trim() } : null;
const advisorError = (message, status, code) => Object.assign(new WorkflowError(message, status), { code });

function createCoopProjectAdvisorService(m) {
  const R = m.CoopProjectAdvisorRequest;
  const lifecycle = require('./coopAdvising.service').createCoopAdvisingService(m);
  async function student(id, transaction, lock = true) {
    uuid(id);
    const owner = await m.Student.findByPk(id, { attributes: ["id", "track", "coop_advisor_teacher_id"], transaction, ...(transaction && lock ? { lock: transaction.LOCK.UPDATE } : {}) });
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
    await student(studentId);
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
    const owner = await student(studentId, transaction, false);
    const latest = await R.findOne({ where: { student_id: studentId, assignment_type: 'project_advisor' }, order: [[literal("CASE WHEN \"CoopProjectAdvisorRequest\".status IN ('pending','confirmed') THEN 0 ELSE 1 END"),'ASC'],['requested_at','DESC'],['id','DESC']], include: [{ model: m.Teacher, as: "requestedTeacher", attributes: TEACHER_FIELDS }], transaction });
    const request = latest && ['pending','confirmed','rejected'].includes(latest.status) ? latest : null;
    const confirmed = owner.coop_advisor_teacher_id ? await m.Teacher.findByPk(owner.coop_advisor_teacher_id, { attributes: TEACHER_FIELDS, transaction }) : null;
    return { advisor_request: request ? { id: request.id, status: request.status, teacher: safeTeacher(request.requestedTeacher), requested_at: request.requested_at, confirmed_at: request.confirmed_at, rejected_at: request.rejected_at, rejection_reason: request.rejection_reason } : { id: null, status: confirmed ? "confirmed" : "none", teacher: null }, confirmed_advisor: safeTeacher(confirmed) };
  }
  async function select(studentId, body, claims) {
    object(body, ['teacher_id']); uuid(body.teacher_id, 'teacher_id');
    if (!claims || claims.id !== studentId) throw new WorkflowError('Student session is required', 403);
    const current = await R.findOne({ where: { student_id: studentId, assignment_type: 'project_advisor', status: { [Op.in]: ['pending','confirmed'] } } });
    const owner = await student(studentId);
    if (owner.coop_advisor_teacher_id || current?.status === 'confirmed') throw advisorError('ไม่สามารถเปลี่ยนอาจารย์ที่ยืนยันแล้วได้', 409, 'ADVISOR_CONFIRMED');
    const context = { role: claims.role, claims };
    if (current?.requested_advisor_teacher_id === body.teacher_id) return read(studentId);
    if (current) await lifecycle.mutate(context, current.id, 'update', { teacher_id: body.teacher_id, expected_version: current.version, reason: 'Student selected a different project advisor' }, { legacy: true });
    else await lifecycle.create(context, { student_id: studentId, teacher_id: body.teacher_id, assignment_type: 'project_advisor' }, { legacy: true });
    return read(studentId);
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
      return requests.map(r => ({ id: r.id, status: r.status, requested_at: r.requested_at, confirmed_at: r.confirmed_at, rejected_at: r.rejected_at, superseded_at: r.superseded_at, rejection_reason: r.rejection_reason, student: r.student.toJSON(), topic: projects.find(p => p.student_id === r.student_id)?.topic || "", academicPeriod: r.academicPeriod?.toJSON() || null }));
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
    decisionPayload(body || {}, decision === 'reject' ? 'reject' : 'approve');
    const row = await R.findByPk(requestId, { attributes: ['id','version','assignment_type','requested_advisor_teacher_id'] });
    if (!row || row.assignment_type !== 'project_advisor' || row.requested_advisor_teacher_id !== teacherId) throw new WorkflowError('Advisor request was not found',404);
    const result = await lifecycle.mutate({ role: claims.role, claims }, row.id, decision, { ...body, expected_version: row.version }, { legacy: true });
    return { id: result.id, status: result.status };
  }
  return { read, select, directory, list, detail, decide };
}
module.exports = { createCoopProjectAdvisorService };
