// APPROVED POLICY / PREPARED CONTRACT ONLY. No authority records, signing,
// generation, Model registration or historical document mutations occur here.
const { uuid, WorkflowError } = require('../validators/roleWorkflow.validator');
const { departmentKey } = require('./superAdminApproval.scope');
const STATUS = Object.freeze({ policy: 'OFFICIAL_DELEGATION_REQUIRED', authorityStorage: 'NOT_INSTALLED', signing: 'DISABLED' });
const DOCUMENT_TYPES = Object.freeze(['cooperation', 'placement']);
const fail = (message, status = 403, code = 'SIGNATORY_DELEGATION_INVALID') => {
  throw Object.assign(new WorkflowError(message, status), { code });
};
const id = value => { try { return uuid(value).toLowerCase(); } catch { fail('ข้อมูลอ้างอิงอำนาจลงนามไม่ครบหรือไม่ถูกต้อง'); } };
const optionalId = value => value == null ? null : id(value);
const department = value => {
  try { return departmentKey(value); }
  catch { fail('ไม่สามารถยืนยันภาควิชาของอำนาจลงนามได้', 403, 'SIGNATORY_SCOPE_INVALID'); }
};
const instant = value => {
  if (!(value instanceof Date) && typeof value !== 'string') fail('ช่วงเวลาอำนาจลงนามไม่ถูกต้อง');
  const milliseconds = new Date(value).getTime();
  if (!Number.isFinite(milliseconds)) fail('ช่วงเวลาอำนาจลงนามไม่ถูกต้อง');
  if (typeof value === 'string' && new Date(milliseconds).toISOString() !== value) fail('เวลามอบอำนาจต้องเป็น UTC timestamp ที่ตรวจสอบได้');
  return milliseconds;
};
function assertDelegationAuthorityAvailable() {
  // Saved signatory_name/position and role Super Admin are not authority proof.
  // No env flag, user-provided certificate or injected resolver opens signing.
  fail('ยังไม่มีแหล่งอำนาจลงนามและหลักฐานมอบอำนาจที่ Backend ตรวจสอบได้', 503, 'SIGNATORY_AUTHORITY_NOT_INSTALLED');
}
async function authorizeDelegatedSigning() {
  assertDelegationAuthorityAvailable();
}
function prepareDelegationUsage({ actualActor, responsibility, signatory, delegation, subject, department: requestedScope, documentType } = {}, now = Date.now()) {
  // Pure STRUCTURAL assessment of a future server-loaded DTO. It never asserts
  // that input records are authentic/official, that a person can delegate, or
  // that the caller may generate/sign. authorizeDelegatedSigning stays closed.
  if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime()) || !DOCUMENT_TYPES.includes(documentType)) fail('ประเภทเอกสารหรือเวลาลงนามไม่ถูกต้อง');
  if (!['super_admin', 'teacher', 'department_staff'].includes(actualActor?.type)) fail('ไม่มี Actual Actor ที่รองรับ');
  const actor = { type: actualActor.type, id: id(actualActor.id) };
  const signerId = id(signatory?.authority_subject_id), delegationId = id(delegation?.id);
  const delegatorId = id(delegation?.delegator_subject_id), delegateeId = id(delegation?.delegatee_subject_id);
  if (signerId !== delegateeId) fail('ผู้ลงนามไม่ตรงกับผู้รับมอบอำนาจ');
  const requestedDepartment = department(requestedScope);
  if (department(delegation?.department) !== requestedDepartment) fail('การมอบอำนาจไม่ครอบคลุมภาควิชาของเอกสาร');
  if (!Array.isArray(delegation?.document_types) || !delegation.document_types.includes(documentType)
    || delegation.document_types.some(value => !DOCUMENT_TYPES.includes(value))) fail('การมอบอำนาจไม่ครอบคลุมประเภทเอกสาร');
  if (delegation.status !== 'active' || !Number.isSafeInteger(delegation.version) || delegation.version < 1) fail('การมอบอำนาจไม่ได้อยู่ในสถานะที่ใช้งานได้');
  const from = instant(delegation.valid_from), until = instant(delegation.valid_until);
  if (from >= until || now < from || now >= until) fail('การมอบอำนาจยังไม่มีผลหรือหมดอายุแล้ว');
  const evidenceId = id(delegation.evidence?.record_id), authorityId = id(delegation.delegator_authority_record_id);
  if (typeof delegation.evidence?.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(delegation.evidence.sha256)) fail('ไม่สามารถอ้างอิงหลักฐานมอบอำนาจได้');
  if (!Number.isSafeInteger(subject?.document_version) || subject.document_version < 1) fail('Revision ของเอกสารไม่ถูกต้อง');
  const usage = {
    actual_actor: actor,
    responsibility: { teacher_id: optionalId(responsibility?.teacher_id), staff_id: optionalId(responsibility?.staff_id) },
    authorized_signatory: { authority_subject_id: signerId },
    delegation_authority: { id: delegationId, version: delegation.version, delegator_subject_id: delegatorId,
      delegatee_subject_id: delegateeId, delegator_authority_record_id: authorityId, evidence_record_id: evidenceId,
      evidence_sha256: delegation.evidence.sha256, status: delegation.status,
      valid_from: new Date(from).toISOString(), valid_until: new Date(until).toISOString() },
    scope: { department: requestedDepartment, document_type: documentType },
    subject: { document_id: id(subject.document_id), document_version: subject.document_version,
      coop_request_id: id(subject.coop_request_id), student_id: id(subject.student_id) },
    evaluated_at: new Date(now).toISOString(),
  };
  return { status: 'STRUCTURALLY_CONSISTENT_NOT_AUTHORIZED', signing_available: false, audit_context: usage };
}
const REQUIRED_STORAGE = Object.freeze({
  status: 'PROPOSAL_NOT_APPLIED',
  entities: Object.freeze(['authority subject identity', 'delegator authority record', 'official delegation evidence',
    'versioned delegation scope and effective interval', 'append-only delegation usage linked to document revision and actual actor']),
  safeguards: Object.freeze(['typed FK integrity with RESTRICT retention', 'evidence provenance and immutable checksum',
    'revocation/status/time checked under transaction locks', 'document revision and authority usage audit committed atomically',
    'no historical signer/snapshot rewrite', 'no automatic delegation from Super Admin role']),
});
module.exports = { STATUS, DOCUMENT_TYPES, REQUIRED_STORAGE, assertDelegationAuthorityAvailable, authorizeDelegatedSigning, prepareDelegationUsage };
