const crypto = require("node:crypto");
const { Op, Transaction } = require("sequelize");
const R = require("./supervisionRules");
const { teacherPage, teacherListPagination } = require('./teacherSearch.service');
const { assertAccountAccess } = require("./adminAccountAccess.service");
const { authorizeActor } = require("./unifiedAuth.service");
const { mustChangePassword } = require("./teacherPassword.policy");
const hash = token => crypto.createHash("sha256").update(token).digest("hex");
const plain = row => row.toJSON();
const name = row => [row.first_name, row.last_name].join(" ");
const mentorData = row => ({ id: row.id, email: row.email, first_name: row.first_name, last_name: row.last_name, position: row.position, verified_at: row.verified_at ? new Date(row.verified_at).toISOString() : null, status: row.status });
function publicAppointment(row, student) {
  const snapshot = row.snapshot, recipient = snapshot.attending_mentor;
  const substitute = snapshot.is_substitute === true;
  return {
    // Only the identity/revision proof needed by the confirmation client.
    id: row.id, version: row.version, status: row.status, confirmed_at: row.confirmed_at,
    visit_number: row.visit_number, scheduled_at: row.scheduled_at,
    snapshot: {
      student: { name: snapshot.student.name, code: snapshot.student.code, major: student.major || null },
      company: { name: snapshot.company.name },
      teacher: { name: snapshot.teacher.name },
      is_substitute: substitute,
      attending_mentor: { first_name: recipient.first_name, last_name: recipient.last_name,
        ...(substitute ? { position: recipient.position, email: recipient.email } : {}) },
      ...(substitute ? { original_mentor: { first_name: snapshot.original_mentor.first_name, last_name: snapshot.original_mentor.last_name } } : {}),
    },
  };
}
function teacherReadField(scope = "supervisor") {
  if (scope === "supervisor") return "supervisor_teacher_id";
  if (scope === "advisor") return "coop_advisor_teacher_id"; // Existing general and results reads only.
  R.fail(400, "INVALID_SCOPE", "ขอบเขตรายชื่อนักศึกษาไม่ถูกต้อง");
}
function createSupervisionService(m, { now = () => new Date() } = {}) {
  const { sequelize, Student, Teacher, Mentor, CoopRequest, SupervisionAppointment: Appointment, SupervisionEvent: Event, SupervisionToken: Token } = m;
  const writerOptions = { isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED };
  async function ready(message = "ระบบนัดนิเทศรอการติดตั้ง migration 019") {
    const [[row]] = await sequelize.query("SELECT to_regclass('public.supervision_appointments') AS name");
    if (!row.name) R.fail(503, "SUPERVISION_SCHEMA_REQUIRED", message);
  }
  async function teacher(id, transaction) {
    const row = await Teacher.findOne({ where: { id, status: "active" }, transaction, ...(transaction && { lock: transaction.LOCK.SHARE }) });
    if (!row) R.fail(403, "TEACHER_INACTIVE", "บัญชีอาจารย์ไม่มีสิทธิ์ใช้งาน");
    return row;
  }
  function sessionTeacherId(claims) {
    if (claims?.actor_type !== "teacher" || !["teacher", "department_head"].includes(claims.role)
      || !claims.id || claims.id !== claims.teacher_id || !Number.isFinite(claims.iat)
      || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000) {
      R.fail(401, "TEACHER_SESSION_REQUIRED", "เซสชันหมดอายุหรือไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่");
    }
    return claims.id;
  }
  async function revalidateTeacherSession(claims, actor, transaction) {
    const id = sessionTeacherId(claims);
    if (actor.id !== id || authorizeActor(actor, "teacher") !== claims.role) {
      R.fail(403, "TEACHER_ROLE_CHANGED", "สิทธิ์ของบัญชีอาจารย์เปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่");
    }
    if (await mustChangePassword(actor)) R.fail(428, "TEACHER_PASSWORD_CHANGE_REQUIRED", "กรุณาเปลี่ยนรหัสผ่านเริ่มต้นก่อนใช้งานระบบ");
    await revalidateAccount(claims, transaction);
  }
  async function revalidateAccount(claims, transaction) {
    const id = sessionTeacherId(claims);
    // Read the same live revocation/enable control as the application middleware.
    await assertAccountAccess(m, "teacher", id, { transaction, issuedAt: claims.iat });
    sessionTeacherId(claims);
  }
  async function owner(id, teacherId, transaction, field = "supervisor_teacher_id") {
    R.uuid(id);
    const row = await Student.findByPk(id, { transaction, ...(transaction && { lock: transaction.LOCK.UPDATE }) });
    if (!row || (teacherId && row[field] !== teacherId)) R.fail(404, "STUDENT_NOT_FOUND", "ไม่พบนักศึกษาในความดูแล");
    if (row.track !== "co_op") R.fail(403, "COOP_REQUIRED", "สำหรับนักศึกษาสหกิจศึกษา");
    return row;
  }
  async function context(student, transaction) {
    const mentor = await Mentor.findOne({ where: { student_id: student.id }, transaction, ...(transaction && { lock: transaction.LOCK.UPDATE }) });
    const requests = await CoopRequest.findAll({ where: { student_id: student.id, status: { [Op.in]: ["approved", "document_issued", "in_progress"] } }, transaction, ...(transaction && { lock: transaction.LOCK.UPDATE }) });
    return { mentor, requests };
  }
  async function listTeacher(id, query = {}) {
    await ready(); await teacher(id);
    R.body(query, ["offset", "limit", "page_size", "search", "year", "semester", "major", "metadata", "sort", "scope"]);
    const { scope, ...filters } = query;
    const field = teacherReadField(scope), kind = field === "supervisor_teacher_id" ? "supervision" : "students";
    const { offset, limit } = teacherListPagination(filters);
    if ((query.offset !== undefined && !['string', 'number'].includes(typeof query.offset))
      || (query.limit !== undefined && !['string', 'number'].includes(typeof query.limit))
      || !Number.isInteger(offset) || offset < 0 || ![10, 25, 50].includes(limit)) R.fail(400, "INVALID_PAGE", "จำนวนรายการต่อหน้าต้องเป็น 10, 25 หรือ 50");
    const result = await teacherPage(m, kind, id, { ...filters, offset, limit }, async (ids, transaction) => {
      const rows = await Student.findAll({ where: { id: { [Op.in]: ids }, [field]: id, track: 'co_op' }, attributes: ["id", "student_id", "first_name", "last_name", "major"], order: [["student_id", "ASC"], ["id", "ASC"]], transaction });
      return rows.map(plain);
    });
    const { rows: students, ...metadata } = result;
    return { students, ...metadata };
  }
  async function detail(studentId, teacherId, scope) {
    await ready();
    const field = teacherReadField(scope);
    const result = await sequelize.transaction(async transaction => {
      if (teacherId) await teacher(teacherId, transaction);
      const student = await owner(studentId, teacherId, transaction, field), ctx = await context(student, transaction);
      const appointments = await Appointment.findAll({ where: { student_id: studentId }, order: [["created_at", "ASC"], ["visit_number", "ASC"]], transaction });
      const events = appointments.length ? await Event.findAll({ where: { appointment_id: { [Op.in]: appointments.map(a => a.id) } }, order: [["created_at", "ASC"], ["version", "ASC"]], transaction }) : [];
      const project = teacherId ? await m.CoopProject.findOne({ where: { student_id: student.id }, attributes: ['topic'], transaction }) : null;
      const periodIds = teacherId ? [...new Set(ctx.requests.map(row => row.academic_period_id).filter(Boolean))] : [];
      const periods = periodIds.length ? await m.CoopAcademicPeriod.findAll({ where: { id: { [Op.in]: periodIds } }, attributes: ['id', 'academic_year', 'semester'], transaction }) : [];
      const byPeriod = new Map(periods.map(row => [row.id, plain(row)]));
      return { student: { id: student.id, name: name(student), code: student.student_id, ...(teacherId ? { major: student.major, topic: project?.topic || '' } : {}) }, mentor: ctx.mentor ? mentorData(ctx.mentor) : null,
        requests: ctx.requests.map(row => ({ id: row.id, company_name: row.company_name, company_address: row.company_address, work_start_date: row.work_start_date, work_end_date: row.work_end_date,
          ...(teacherId ? { academicPeriod: byPeriod.get(row.academic_period_id) || null } : {}) })),
        appointments: appointments.map(plain), history: events.map(plain) };
    });
    const { optionalWorkLocations, workLocationProjection } = require('./workLocation.service');
    const locations = await optionalWorkLocations(m, result.requests.map(row => row.id));
    result.requests = result.requests.map(row => ({ ...row, work_location: workLocationProjection(locations, row.id) }));
    if (teacherId) await teacher(teacherId);
    const student = await owner(studentId, teacherId, undefined, field);
    if (teacherId) {
      result.can_manage_appointments = student.supervisor_teacher_id === teacherId;
      if (field === "supervisor_teacher_id") {
        result.appointments = result.appointments.map(row => ({ ...row, owned_by_current_supervisor: row.teacher_id === teacherId }));
      }
    }
    return result;
  }
  async function revokeOutstandingTokens(appointmentId, revokedAt, transaction) {
    // Original and substitute confirmations use the same appointment token store.
    await Token.update({ revoked_at: revokedAt }, { where: { appointment_id: appointmentId, revoked_at: null, consumed_at: null }, transaction });
  }
  async function issue(row, transaction) {
    const to = row.snapshot?.attending_mentor?.email;
    if (!R.isRecipientEmail(to)) R.fail(409, "APPOINTMENT_RECIPIENT_INVALID", "อีเมลผู้เข้าร่วมนัดไม่ถูกต้อง กรุณาตรวจสอบข้อมูลนัดหมาย");
    const issuedAt = now(), scheduledAt = new Date(row.scheduled_at).getTime();
    if (scheduledAt <= issuedAt.getTime()) R.fail(409, "APPOINTMENT_PASSED", "นัดหมายถึงเวลาแล้ว ไม่สามารถส่งลิงก์ได้");
    await revokeOutstandingTokens(row.id, issuedAt, transaction);
    const token = crypto.randomBytes(32).toString("hex");
    await Token.create({ appointment_id: row.id, version: row.version, token_hash: hash(token), expires_at: new Date(Math.min(issuedAt.getTime() + 7 * 86400000, scheduledAt)) }, { transaction });
    return { to, token };
  }
  async function event(row, action, actorName, teacherId, reason, transaction) {
    await Event.create({ appointment_id: row.id, version: row.version, action, actor_name: actorName, teacher_id: teacherId || null, reason, snapshot: plain(row) }, { transaction });
  }
  async function save(claims, studentId, visit, input, update) {
    const teacherId = sessionTeacherId(claims);
    await ready();
    if (![1, 2].includes(visit)) R.fail(400, "INVALID_VISIT", "ครั้งนิเทศต้องเป็น 1 หรือ 2");
    const clean = R.schedule(input, now());
    if (update ? !Number.isInteger(input.version) || input.version < 1 : input.version !== undefined || input.reason !== undefined) R.fail(400, "INVALID_VERSION", "เวอร์ชันไม่ถูกต้อง");
    const reason = update ? R.text(input.reason, true) : "";
    return sequelize.transaction(writerOptions, async transaction => {
      const actor = await teacher(teacherId, transaction), student = await owner(studentId, teacherId, transaction), ctx = await context(student, transaction);
      if (ctx.requests.length !== 1 || !ctx.requests[0].work_start_date || !ctx.requests[0].work_end_date || !ctx.requests[0].company_name?.trim()) R.fail(409, "PLACEMENT_REQUIRED", "ต้องมีคำร้องที่อนุมัติ พร้อมบริษัทและช่วงฝึกงานชัดเจนเพียงรายการเดียว");
      const request = ctx.requests[0], mentor = ctx.mentor;
      if (input.request_id !== undefined && R.uuid(input.request_id).toLowerCase() !== request.id) R.fail(409, "PLACEMENT_CHANGED", "คำร้องสำหรับนัดนิเทศเปลี่ยนแล้ว กรุณาเปิดรายละเอียดใหม่");
      if (!mentor || mentor.status !== "verified" || !mentor.verified_at) R.fail(409, "VERIFIED_MENTOR_REQUIRED", "พี่เลี้ยงต้องยืนยันข้อมูลก่อนนัดนิเทศ");
      if (new Date(mentor.verified_at).getTime() !== Date.parse(input.mentor_verified_at)) R.fail(409, "MENTOR_CHANGED", "ข้อมูลพี่เลี้ยงเปลี่ยนแล้ว กรุณาตรวจสอบใหม่");
      if (input.date < request.work_start_date || input.date > request.work_end_date) R.fail(400, "OUTSIDE_INTERNSHIP", "วันนิเทศอยู่นอกช่วงฝึกงาน");
      if (clean.substitute?.email === mentor.email) R.fail(400, "INVALID_SUBSTITUTE", "พี่เลี้ยงแทนต้องเป็นคนละอีเมลกับพี่เลี้ยงเดิม");
      let row = await Appointment.findOne({ where: { request_id: request.id, visit_number: visit }, transaction, lock: transaction.LOCK.UPDATE });
      if (!update && row) R.fail(409, "DUPLICATE_APPOINTMENT", "มีนัดหมายสำหรับครั้งนี้แล้ว");
      if (update && !row) R.fail(404, "APPOINTMENT_NOT_FOUND", "ไม่พบนัดหมาย");
      if (row && row.teacher_id !== teacherId) R.fail(409, "STALE_APPOINTMENT", "นัดเดิมเป็นของอาจารย์คนอื่น ไม่สามารถแก้ไขหรือโอนนัดได้");
      if (row && (row.version !== input.version || row.mentor_id !== mentor.id)) R.fail(409, "STALE_APPOINTMENT", "ข้อมูลหรือผู้ดูแลเปลี่ยนแล้ว กรุณาโหลดใหม่");
      if (row && !["pending_confirmation", "confirmed"].includes(row.status)) R.fail(409, "APPOINTMENT_NOT_ACTIVE", "นัดนี้ไม่มีผลแล้ว ไม่สามารถเลื่อนหรือเปิดใช้งานอีกครั้ง");
      if (row) {
        const [[schema]] = await sequelize.query("SELECT to_regclass('public.supervision_results') AS name", { transaction });
        if (schema.name && await m.SupervisionResult.count({ where: { appointment_id: row.id }, transaction })) R.fail(409, "APPOINTMENT_HAS_RESULT", "นัดมีบันทึกผลนิเทศแล้ว เลื่อนหรือแก้ไขนัดไม่ได้");
      }
      await revalidateTeacherSession(claims, actor, transaction);
      const checkedAt = now();
      if (row && new Date(row.scheduled_at) <= checkedAt) R.fail(409, "APPOINTMENT_PASSED", "นัดที่ถึงเวลาแล้วแก้ไขไม่ได้");
      if (clean.scheduled_at <= checkedAt) R.fail(400, "PAST_APPOINTMENT", "นัดหมายต้องเป็นวันเวลาในอนาคต (Asia/Bangkok)");
      const snapshot = { student: { id: student.id, name: name(student), code: student.student_id }, company: { id: request.company_id, name: request.company_name, address: request.company_address }, teacher: { id: actor.id, name: name(actor) }, original_mentor: mentorData(mentor), attending_mentor: clean.substitute || mentorData(mentor), is_substitute: !!clean.substitute };
      const data = { scheduled_at: clean.scheduled_at, notes: clean.notes, snapshot, status: "pending_confirmation", version: row ? row.version + 1 : 1, confirmed_at: null };
      row = row ? await row.update(data, { transaction }) : await Appointment.create({ ...data, student_id: student.id, request_id: request.id, teacher_id: actor.id, mentor_id: mentor.id, visit_number: visit }, { transaction });
      await event(row, update ? "rescheduled" : "scheduled", name(actor), actor.id, reason, transaction);
      // Writes so far are uncommitted. If access was revoked meanwhile, roll all of them back.
      await revalidateAccount(claims, transaction);
      return { appointment: plain(row), delivery: await issue(row, transaction) };
    });
  }
  async function cancel(claims, studentId, appointmentId, input) {
    const teacherId = sessionTeacherId(claims);
    R.uuid(studentId); R.uuid(appointmentId);
    R.body(input, ["expected_version", "reason"]);
    if (!Number.isSafeInteger(input.expected_version) || input.expected_version < 1 || input.expected_version > 2147483647) R.fail(400, "INVALID_VERSION", "เวอร์ชันไม่ถูกต้อง");
    const reason = R.text(input.reason, true);
    await ready();
    return sequelize.transaction(writerOptions, async transaction => {
      const actor = await teacher(teacherId, transaction);
      const student = await owner(studentId, actor.id, transaction);
      // Cancellation does not require a currently eligible placement or mailbox.
      // Student serializes all writers before they can take child locks.
      const row = await Appointment.findOne({ where: { id: appointmentId, student_id: student.id, teacher_id: actor.id }, transaction, lock: transaction.LOCK.UPDATE });
      if (!row) R.fail(404, "APPOINTMENT_NOT_FOUND", "ไม่พบนัดหมาย");
      const result = await m.SupervisionResult.findOne({ where: { appointment_id: row.id }, attributes: ["id", "status"], transaction, lock: transaction.LOCK.UPDATE });
      await revalidateTeacherSession(claims, actor, transaction);
      if (row.version !== input.expected_version) R.fail(409, "STALE_APPOINTMENT", "ข้อมูลนัดเปลี่ยนแล้ว กรุณาโหลดและตรวจสอบใหม่ก่อนยกเลิก");
      if (row.status === "cancelled") R.fail(409, "APPOINTMENT_ALREADY_CANCELLED", "นัดนี้ถูกยกเลิกอย่างเป็นทางการแล้ว");
      if (!["pending_confirmation", "confirmed"].includes(row.status)) R.fail(409, "APPOINTMENT_NOT_ACTIVE", "ไม่สามารถยกเลิกนัดในสถานะปัจจุบันได้");

      if (result?.status === "completed") R.fail(409, "APPOINTMENT_RESULT_FINALIZED", "นัดนี้มีผลนิเทศที่เสร็จสมบูรณ์แล้ว ไม่สามารถยกเลิกได้");
      if (result?.status === "draft") R.fail(409, "APPOINTMENT_RESULT_DRAFT", "มีร่างผลนิเทศที่บันทึกแล้ว กรุณาจัดการร่างผ่านขั้นตอนยกเลิกร่างอย่างเป็นทางการก่อนยกเลิกนัด");
      if (result) R.fail(409, "APPOINTMENT_HAS_RESULT", "นัดนี้มีบันทึกผลนิเทศที่ยังไม่รองรับการยกเลิกนัด กรุณาติดต่อผู้ดูแลระบบ");

      const cancelledAt = now();
      await row.update({ status: "cancelled", version: row.version + 1 }, { transaction });
      await revokeOutstandingTokens(row.id, cancelledAt, transaction);
      const history = await Event.create({ appointment_id: row.id, version: row.version, action: "cancelled", actor_name: name(actor), teacher_id: actor.id,
        actor_role: claims.role, reason, created_at: cancelledAt, snapshot: plain(row) }, { transaction });
      await revalidateAccount(claims, transaction);
      return { appointment: plain(row), cancellation: { id: history.id, cancelled_at: history.created_at } };
    });
  }
  async function live(row, student, mentor, requests) {
    const original = row.snapshot?.original_mentor;
    if (row.student_id !== student.id || ![1, 2].includes(row.visit_number) || row.teacher_id !== student.supervisor_teacher_id || !mentor || row.mentor_id !== mentor.id || !original || Object.entries(mentorData(mentor)).some(([key, value]) => original[key] !== value) || !requests.some(r => r.id === row.request_id)) R.fail(403, "APPOINTMENT_SCOPE_CHANGED", "ผู้ดูแล ข้อมูลพี่เลี้ยง หรือคำร้องเปลี่ยนแล้ว กรุณาติดต่ออาจารย์");
    if (!R.isRecipientEmail(row.snapshot?.attending_mentor?.email)) R.fail(409, "APPOINTMENT_RECIPIENT_INVALID", "อีเมลผู้เข้าร่วมนัดไม่ถูกต้อง กรุณาติดต่ออาจารย์");
    if (new Date(row.scheduled_at) <= now()) R.fail(410, "APPOINTMENT_PASSED", "นัดหมายถึงเวลาแล้ว ไม่สามารถยืนยันผ่านลิงก์ได้");
  }
  async function resend(claims, studentId, id, input) {
    const teacherId = sessionTeacherId(claims);
    await ready(); R.uuid(id); R.body(input, ["version"]);
    if (!Number.isInteger(input.version)) R.fail(400, "INVALID_VERSION", "เวอร์ชันไม่ถูกต้อง");
    return sequelize.transaction(writerOptions, async transaction => {
      const actor = await teacher(teacherId, transaction), student = await owner(studentId, teacherId, transaction), ctx = await context(student, transaction);
      const row = await Appointment.findOne({ where: { id, student_id: studentId, teacher_id: teacherId }, transaction, lock: transaction.LOCK.UPDATE });
      if (!row) R.fail(404, "APPOINTMENT_NOT_FOUND", "ไม่พบนัดหมาย");
      if (row.status !== "pending_confirmation" || row.version !== input.version) R.fail(409, "STALE_APPOINTMENT", "ข้อมูลเปลี่ยนแล้ว กรุณาโหลดใหม่");
      await live(row, student, ctx.mentor, ctx.requests);
      await revalidateTeacherSession(claims, actor, transaction);
      return issue(row, transaction);
    });
  }
  async function scope(token, input) {
    await ready("ระบบนัดนิเทศยังไม่พร้อม กรุณาติดต่ออาจารย์นิเทศ");
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) R.fail(401, "INVALID_APPOINTMENT_TOKEN", "ลิงก์นัดหมายไม่ถูกต้อง");
    const tokenHash = hash(token);
    const candidate = await Token.findOne({ where: { token_hash: tokenHash }, include: [{ model: Appointment }] });
    const preliminary = candidate?.SupervisionAppointment;
    if (!preliminary) R.fail(401, "INVALID_APPOINTMENT_TOKEN", "ลิงก์นัดหมายไม่ถูกต้อง");
    return sequelize.transaction(writerOptions, async transaction => {
      await teacher(preliminary.teacher_id, transaction);
      const student = await owner(preliminary.student_id, preliminary.teacher_id, transaction), ctx = await context(student, transaction);
      const row = await Appointment.findByPk(preliminary.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!row) R.fail(404, "APPOINTMENT_NOT_FOUND", "ไม่พบนัดหมาย");
      const access = await Token.findOne({ where: { id: candidate.id, appointment_id: row.id, token_hash: tokenHash }, transaction, lock: transaction.LOCK.UPDATE });
      if (!access || access.revoked_at || access.consumed_at || !(new Date(access.expires_at) > now()) || access.version !== row.version || row.status !== "pending_confirmation") R.fail(410, "APPOINTMENT_TOKEN_EXPIRED", "ลิงก์หมดอายุ ถูกใช้ หรือถูกแทนที่ กรุณาขอลิงก์ล่าสุด");
      await live(row, student, ctx.mentor, ctx.requests);
      if (input !== undefined) {
        R.body(input, ["version", "confirm_identity"]);
        if (input.confirm_identity !== true) R.fail(400, "IDENTITY_CONFIRMATION_REQUIRED", "กรุณาตรวจสอบและยืนยันข้อมูลส่วนบุคคลของคุณ");
        if (input.version !== row.version) R.fail(409, "STALE_APPOINTMENT", "ข้อมูลเปลี่ยนแล้ว กรุณาโหลดใหม่");
        const confirmedAt = now();
        await row.update({ status: "confirmed", confirmed_at: confirmedAt, version: row.version + 1 }, { transaction });
        await access.update({ consumed_at: confirmedAt }, { transaction });
        await event(row, "confirmed", name(row.snapshot.attending_mentor), null, "ยืนยันข้อมูลส่วนบุคคลและนัดหมาย", transaction);
      }
      return { appointment: publicAppointment(row, student) };
    });
  }
  return { listTeacher, detail, save, cancel, resend, scope };
}
module.exports = { createSupervisionService };
