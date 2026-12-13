const p = require('./superAdmin.policy');
const { resolveAdminPrincipal } = require('./teacherAdminGrant.service');
const { WorkflowError } = require('../validators/roleWorkflow.validator');
const scope = require('./superAdminApproval.scope');
const POLICY_STATUS = Object.freeze({ principle: 'APPROVED', operations: 'APPROVED',
  scope: 'APPROVED_DEPARTMENT_ONLY', history: 'APPROVED_APPEND_ONLY',
  scopeStorage: 'NOT_INSTALLED', activeGrants: 'NOT_ACTIVATED', activation: 'CLOSED' });
const POLICY_VERSION = 'owner-approved-2026-11-22';

// Owner-approved operation keys. Still NOT registered/granted in the active
// allowlist: deployment and explicit per-principal grants are separate stages.
const OPERATIONS = Object.freeze({
  advisor_review: Object.freeze({ approve: 'coop-requests.advisor-approve', reject: 'coop-requests.advisor-reject' }),
  department_head_review: Object.freeze({ approve: 'coop-requests.head-approve', reject: 'coop-requests.head-reject' }),
  history: 'coop-requests.history.read',
});
function fail(message, status, code) {
  throw Object.assign(new WorkflowError(message, status), { code });
}
function assertPolicyApproved() {
  if (POLICY_STATUS.operations !== 'APPROVED' || POLICY_STATUS.scope !== 'APPROVED_DEPARTMENT_ONLY')
    fail('Approval policy ไม่พร้อมใช้งาน', 503, 'ADMIN_APPROVAL_POLICY_UNAVAILABLE');
}
function resolvePermission(command) {
  if (command?.stage === 'history' && command.decision === undefined) return OPERATIONS.history;
  if (command && ['advisor_review', 'department_head_review'].includes(command.stage)
    && ['approve', 'reject'].includes(command.decision)) return OPERATIONS[command.stage][command.decision];
  fail('ไม่รองรับ Approval operation', 403, 'ADMIN_APPROVAL_FORBIDDEN');
}
function requireOperationPermission(principal, command) {
  const permission = resolvePermission(command);
  if (!p.allowed(principal, permission)) fail('ไม่มีสิทธิ์สำหรับ Approval operation นี้', 403, 'ADMIN_APPROVAL_FORBIDDEN');
  return permission;
}
function assertSession(claims, now = Date.now()) {
  if (!claims || !Number.isFinite(claims.iat) || !Number.isFinite(claims.exp)
    || claims.exp <= now / 1000 || claims.iat > now / 1000 || claims.exp <= claims.iat) {
    fail('Admin Session หมดอายุหรือไม่ถูกต้อง', 401, 'ADMIN_APPROVAL_SESSION_REQUIRED');
  }
  const native = claims.actor_type === 'super_admin' && claims.role === 'super_admin'
    && claims.super_admin_id === claims.id && claims.teacher_id === undefined
    && Number.isInteger(claims.session_version) && claims.session_version >= 0;
  const teacher = claims.actor_type === 'teacher' && claims.role === 'teacher'
    && claims.teacher_id === claims.id && claims.super_admin_id === undefined
    && typeof claims.admin_grant_id === 'string'
    && Number.isInteger(claims.admin_session_version) && claims.admin_session_version >= 0;
  if ((!native && !teacher) || claims.student_id !== undefined || claims.staff_id !== undefined) {
    fail('ไม่มี Admin identity ที่รองรับ', 403, 'ADMIN_APPROVAL_FORBIDDEN');
  }
  try { p.uuid(claims.id, 'actor id'); if (teacher) p.uuid(claims.admin_grant_id, 'admin grant id'); }
  catch { fail('Admin Session ไม่ถูกต้อง', 401, 'ADMIN_APPROVAL_SESSION_REQUIRED'); }
}
async function authorizeOperation(models, claims, command, transaction, now = Date.now()) {
  assertPolicyApproved();
  p.developmentOnly(); assertSession(claims, now);
  resolvePermission(command);
  const principal = await resolveAdminPrincipal(models, claims, { transaction,
    ...(command.stage === 'history' ? {} : { lock: transaction.LOCK.UPDATE }) });
  if (!principal) fail('Admin Session ถูกเพิกถอนแล้ว', 401, 'ADMIN_APPROVAL_SESSION_REQUIRED');
  const permission = requireOperationPermission(principal, command);
  return Object.freeze({ principal, permission, policy_version: POLICY_VERSION });
}
async function authorizeScope(input) {
  return scope.authorizeRequestScope(input);
}
function authorizationAuditContext(authorization, scoped) {
  return { policy_version: authorization.policy_version, permission: authorization.permission,
    scope: { department: scoped.department, source: scoped.source, registry_id: scoped.registry_id,
      registry_version: scoped.registry_version, grant_id: scoped.grant_id, grant_version: scoped.grant_version } };
}
module.exports = { POLICY_STATUS, POLICY_VERSION, OPERATIONS, assertPolicyApproved, assertSession, resolvePermission,
  requireOperationPermission, authorizeOperation, authorizeScope, authorizationAuditContext, fail };
