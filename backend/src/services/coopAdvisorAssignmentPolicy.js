const { Op } = require('sequelize');
const { WorkflowError } = require('../validators/coopAdvising.validator');
const { assertSoloProjectOperation, SCHEMA_CODE } = require('./studentProjectPartner.service');

const messages = Object.freeze({
  ADVISOR_POLICY_SCHEMA_REQUIRED: 'ระบบจัดสรรอาจารย์และหลักฐานการยื่นสอบยังไม่พร้อม กรุณาติดต่อผู้ดูแลระบบ',
  ADVISOR_SUBMISSION_UNKNOWN: 'ยังยืนยันประวัติการยื่นสอบหัวข้อไม่ได้ กรุณาให้ผู้ดูแลตรวจหลักฐานก่อนดำเนินการ',
  ADVISOR_SUBMISSION_LOCKED: 'ยื่นสอบหัวข้ออย่างเป็นทางการแล้ว ไม่สามารถเปลี่ยนอาจารย์ได้',
  ADVISOR_ASSIGNMENT_INCONSISTENT: 'ข้อมูลอาจารย์ที่ปรึกษาและอาจารย์นิเทศไม่สอดคล้องกัน กรุณาให้ผู้ดูแลตรวจสอบ',
  ADVISOR_APPOINTMENT_ACTIVE: 'ยังมีนัดนิเทศที่มีผล ต้องยกเลิกนัดเดิมตามขั้นตอนก่อนเปลี่ยนอาจารย์',
  ADVISOR_RESULT_DRAFT: 'มีร่างผลนิเทศที่บันทึกแล้ว ยังเปลี่ยนอาจารย์ไม่ได้จนกว่าจะจัดการตามขั้นตอนที่อนุญาต',
  ADVISOR_RESULT_FINALIZED: 'มีผลนิเทศที่เสร็จสมบูรณ์แล้ว ไม่สามารถเปลี่ยนอาจารย์ได้',
  ADVISOR_SUPERVISOR_PAIRED: 'อาจารย์นิเทศต้องเป็นคนเดียวกับอาจารย์ที่ปรึกษาโครงงาน ไม่สามารถจัดสรรแยกกันได้',
  ADVISOR_REPLACEMENT_REQUIRED: 'ต้องเสนออาจารย์คนใหม่และให้อาจารย์ที่ถูกเสนอเป็นผู้ตอบรับ ไม่สามารถถอดอาจารย์เดิมโดยตรง',
  ADVISOR_ASSIGNMENT_STALE: 'อาจารย์ปัจจุบันเปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุดและตรวจสอบก่อนดำเนินการ',
  ADVISOR_ALLOCATION_SCOPE_CHANGED: 'สิทธิ์ของผู้เสนอเปลี่ยนแล้ว กรุณาให้ผู้มีสิทธิ์ตรวจสอบคำขอนี้อีกครั้ง',
  ADVISOR_PARTNER_ASSIGNMENT_LOCKED: 'โครงการมีสมาชิกคู่ ยังไม่อนุญาตให้เปลี่ยนอาจารย์ของสมาชิกคนใดคนหนึ่ง',
});

function fail(code, status = 409) {
  throw Object.assign(new WorkflowError(messages[code], status), { code });
}

function requireProjectAdvisor(type) {
  if (type !== 'project_advisor') fail('ADVISOR_SUPERVISOR_PAIRED');
}

function assertPair(student) {
  if ((student.coop_advisor_teacher_id ?? null) !== (student.supervisor_teacher_id ?? null)) fail('ADVISOR_ASSIGNMENT_INCONSISTENT');
}

async function withPolicySchema(work) {
  try { return await work(); }
  catch (error) {
    if (['42P01', '42703'].includes(error.original?.code || error.parent?.code)) fail('ADVISOR_POLICY_SCHEMA_REQUIRED', 503);
    throw error;
  }
}

async function submissionState(m, studentId, transaction) {
  if (!m.CoopTopicSubmissionEvidence) fail('ADVISOR_POLICY_SCHEMA_REQUIRED', 503);
  const rows = await withPolicySchema(() => m.CoopTopicSubmissionEvidence.findAll({ where: { student_id: studentId }, transaction }));
  const submitted = rows.find(row => row.classification === 'SUBMITTED');
  if (submitted) return { classification: 'SUBMITTED', evidence: submitted };
  if (rows.some(row => row.classification === 'NOT_SUBMITTED')) return { classification: 'NOT_SUBMITTED' };
  return { classification: 'UNKNOWN' };
}

// Caller holds Student FOR UPDATE. All current supervision writers acquire that
// lock before mutating appointments/results, so these reads need no child locks.
async function assertAssignmentChange(m, student, transaction) {
  const { classification } = await submissionState(m, student.id, transaction);
  if (classification === 'SUBMITTED') fail('ADVISOR_SUBMISSION_LOCKED');
  if (classification !== 'NOT_SUBMITTED') fail('ADVISOR_SUBMISSION_UNKNOWN');
  assertPair(student);
  if (!m.SupervisionAppointment || !m.SupervisionResult) fail('ADVISOR_POLICY_SCHEMA_REQUIRED', 503);
  await withPolicySchema(async () => {
    const appointments = await m.SupervisionAppointment.findAll({ where: { student_id: student.id }, attributes: ['id', 'status'], transaction });
    // Query even when there are no appointments: a missing Result schema is
    // not evidence that there are no persisted results.
    const results = await m.SupervisionResult.findAll({
      where: { appointment_id: { [Op.in]: appointments.map(row => row.id) } }, attributes: ['status'], transaction,
    });
    if (results.some(row => row.status === 'completed')) fail('ADVISOR_RESULT_FINALIZED');
    if (results.some(row => row.status === 'draft')) fail('ADVISOR_RESULT_DRAFT');
    // No Draft cancellation contract is installed here; do not trust new result statuses yet.
    if (results.length) fail('ADVISOR_POLICY_SCHEMA_REQUIRED', 503);
    if (appointments.some(row => row.status !== 'cancelled')) fail('ADVISOR_APPOINTMENT_ACTIVE');
  });
}

async function writePair(m, student, teacherId, transaction) {
  if (student.coop_advisor_teacher_id !== teacherId || student.supervisor_teacher_id !== teacherId) {
    try { await assertSoloProjectOperation(m, student.id, transaction); }
    catch (error) {
      if (error.code === 'PARTNER_POLICY_PENDING') fail('ADVISOR_PARTNER_ASSIGNMENT_LOCKED');
      if (error.code === SCHEMA_CODE) fail('ADVISOR_POLICY_SCHEMA_REQUIRED', 503);
      throw error;
    }
  }
  await assertAssignmentChange(m, student, transaction);
  const values = { coop_advisor_teacher_id: teacherId, supervisor_teacher_id: teacherId };
  await student.update(values, { fields: Object.keys(values), transaction });
}

module.exports = { messages, fail, requireProjectAdvisor, assertPair, submissionState, assertAssignmentChange, writePair };
