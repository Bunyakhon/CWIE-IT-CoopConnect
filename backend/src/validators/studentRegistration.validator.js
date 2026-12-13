const { WorkflowError } = require('./roleWorkflow.validator');
const { MAX_PERSON_NAME_LENGTH, isThaiPersonName } = require('./personName.validator');
const { studentIdFromEmail } = require('../services/studentIdentity');
// One registration contract for public registration and authorized provisioning.
// No JWT, account linking, enrollment assertion or database writes here.
function studentRegistrationValues(body) {
  const { first_name, last_name, email, password } = body || {};
  if (!body || Array.isArray(body) || Object.keys(body).some(key => !['first_name', 'last_name', 'email', 'password'].includes(key))
    || [email, password].some(value => typeof value !== 'string' || !value.trim()) || email.length > 254
    || password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) throw new WorkflowError('กรุณากรอกข้อมูลให้ครบถ้วน');
  for (const [name, label] of [[first_name, 'ชื่อ'], [last_name, 'นามสกุล']]) {
    if (!isThaiPersonName(name)) throw new WorkflowError(typeof name === 'string' && [...name.trim()].length > MAX_PERSON_NAME_LENGTH
      ? `${label}ต้องมีความยาวไม่เกิน ${MAX_PERSON_NAME_LENGTH} อักขระ` : `กรุณากรอก${label}เป็นภาษาไทยเท่านั้น`);
  }
  const normalizedEmail = email.trim().toLowerCase(), studentId = studentIdFromEmail(normalizedEmail);
  if (!studentId) throw new WorkflowError('กรุณาใช้อีเมล s ตามด้วยรหัสนักศึกษา 13 หลัก @kmutnb.ac.th หรือโดเมนนักศึกษาเดิมที่ระบบรองรับ');
  return { first_name: first_name.trim(), last_name: last_name.trim(), email: normalizedEmail, password, student_id: studentId, track: 'co_op', status: 'pending' };
}
module.exports = { studentRegistrationValues };
