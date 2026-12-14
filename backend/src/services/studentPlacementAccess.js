const { Op } = require('sequelize');
const { uuid } = require('../validators/roleWorkflow.validator');
const { assertAccountAccess } = require('./adminAccountAccess.service');
const PLACEMENT_STATUSES = ['approved', 'document_issued', 'in_progress'];
const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };
async function studentOwner(m, claims, transaction, lock = false) {
  if (claims?.role !== 'student' || claims.actor_type !== 'student' || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000)
    fail(401, 'STUDENT_SESSION_REQUIRED', 'กรุณาเข้าสู่ระบบนักศึกษาอีกครั้ง');
  uuid(claims.id);
  const student = await m.Student.findByPk(claims.id, { attributes: ['id', 'student_id', 'track'], transaction,
    ...(lock ? { lock: transaction.LOCK.SHARE } : {}) });
  if (!student || student.student_id !== claims.student_id) fail(401, 'STUDENT_SESSION_REQUIRED', 'สถานะเข้าสู่ระบบเปลี่ยนแล้ว');
  if (student.track !== 'co_op') fail(403, 'COOP_REQUIRED', 'สำหรับนักศึกษาสหกิจศึกษาเท่านั้น');
  await assertAccountAccess(m, 'student', student.id, { transaction, issuedAt: claims.iat });
  return student;
}
async function currentPlacement(m, studentId, transaction, lock = false, statuses = PLACEMENT_STATUSES) {
  // Same single-placement rule used by Supervision and S12. No latest-row guess.
  const rows = await m.CoopRequest.findAll({ where: { student_id: studentId, status: { [Op.in]: statuses } },
    attributes: ['id', 'student_id', 'company_id', 'company_name', 'company_address', 'company_province', 'job_posting_id', 'academic_period_id',
      'status', 'work_start_date', 'work_end_date', 'started_at'], order: [['id', 'ASC']], transaction,
    ...(lock ? { lock: transaction.LOCK.UPDATE } : {}), limit: 2 });
  if (rows.length !== 1) return { placement: null, state: rows.length ? 'ambiguous_placement' : 'no_placement',
    message: rows.length ? 'มีรอบฝึกงานที่เข้าเงื่อนไขหลายรายการ ยังไม่เลือกบริษัทแทนคุณ กรุณาตรวจสอบข้อมูลกับเจ้าหน้าที่' : 'ยังไม่มีรอบฝึกงานที่อนุมัติและเข้าเงื่อนไข' };
  const row = rows[0];
  const [period, job] = await Promise.all([
    row.academic_period_id ? m.CoopAcademicPeriod.findByPk(row.academic_period_id, { attributes: ['academic_year', 'semester'], transaction }) : null,
    row.job_posting_id ? m.JobPosting.findByPk(row.job_posting_id, { attributes: ['title'], transaction }) : null,
  ]);
  return { state: 'ready', placement: { id: row.id, company_id: row.company_id, company_name: row.company_name,
    company_address: row.company_address, company_province: row.company_province, job_title: job?.title || null,
    academic_year: period?.academic_year || null, semester: period?.semester || null, status: row.status,
    work_start_date: row.work_start_date, work_end_date: row.work_end_date, started_at: row.started_at } };
}
module.exports = { studentOwner, currentPlacement, PLACEMENT_STATUSES, fail };
