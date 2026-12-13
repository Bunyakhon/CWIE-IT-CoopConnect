const { uuid, WorkflowError } = require('../validators/roleWorkflow.validator');
const STATUS = Object.freeze({ policy: 'APPROVED', managedDepartments: 'STORAGE_NOT_INSTALLED', adminScopes: 'STORAGE_NOT_INSTALLED' });
const fail = (message, status, code) => { throw Object.assign(new WorkflowError(message, status), { code }); };
const key = value => { try { return uuid(value).toLowerCase(); } catch { return null; } };
function departmentKey(value) {
  // Exact legacy Teacher.department value; no case-folding, major/email
  // inference, numeric Frontend department ID or hardcoded department label.
  if (typeof value !== 'string' || !value || value !== value.trim() || value.length > 255 || /[\u0000-\u001f\u007f]/.test(value)) {
    fail('ไม่สามารถยืนยันภาควิชาจากข้อมูล Backend ได้', 403, 'ADMIN_APPROVAL_SCOPE_UNRESOLVED');
  }
  return value;
}
function requestDepartment({ student, request, advisor }) {
  if (!key(student?.id) || !key(request?.id) || key(request?.student_id) !== key(student?.id)) {
    fail('คำร้องหรือความสัมพันธ์กับนักศึกษาไม่ถูกต้อง', 409, 'ADMIN_APPROVAL_REQUEST_CONTEXT_CONFLICT');
  }
  if (!key(student?.advisor_teacher_id) || !key(advisor?.id) || key(advisor.id) !== key(student.advisor_teacher_id)) {
    fail('ไม่สามารถยืนยันภาควิชาผ่านอาจารย์ที่ปรึกษาชั้นเรียนได้', 403, 'ADMIN_APPROVAL_SCOPE_UNRESOLVED');
  }
  // As with the existing Head scope, this identifies responsibility; it does
  // not impersonate the advisor or make their role/status the Admin's role.
  return departmentKey(advisor.department);
}
function assertScopeStorageInstalled() {
  // Native Admin has no department field. Teacher membership is NOT a scope
  // grant. No reviewed managed-department registry/Admin scope store exists.
  // A future DB-backed implementation must resolve and lock LIVE records here.
  fail('ยังไม่มี Backend registry ของภาควิชาที่ระบบรับผิดชอบและขอบเขต Admin ที่ตรวจสอบได้', 503, 'ADMIN_APPROVAL_SCOPE_NOT_INSTALLED');
}
async function loadDepartmentScope() {
  assertScopeStorageInstalled();
}
function matchDepartment({ principal, department, context }) {
  // Pure integration contract, NOT an authority source. Runtime callers obtain
  // context only from loadDepartmentScope(), never body/claims/injected callback.
  const principalId = key(principal?.id), wanted = departmentKey(department);
  if (!principalId || context?.source !== 'verified_database_scope' || key(context.principal_id) !== principalId
    || !key(context.registry_id) || !key(context.grant_id) || context.registry_active !== true || context.grant_active !== true
    || !Number.isSafeInteger(context.registry_version) || context.registry_version < 1
    || !Number.isSafeInteger(context.grant_version) || context.grant_version < 1) {
    fail('ไม่มีหลักฐาน Backend scope ที่ใช้งานได้', 503, 'ADMIN_APPROVAL_SCOPE_NOT_INSTALLED');
  }
  if (departmentKey(context.managed_department) !== wanted || departmentKey(context.granted_department) !== wanted) {
    fail('คำร้องอยู่นอกภาควิชาที่ได้รับสิทธิ์', 403, 'ADMIN_APPROVAL_SCOPE_FORBIDDEN');
  }
  return Object.freeze({ department: wanted, source: context.source, registry_id: context.registry_id,
    registry_version: context.registry_version, grant_id: context.grant_id, grant_version: context.grant_version });
}
async function authorizeRequestScope(input) {
  const department = requestDepartment(input);
  const context = await loadDepartmentScope(input.models, input.principal, input.transaction);
  return matchDepartment({ principal: input.principal, department, context });
}
module.exports = { STATUS, departmentKey, requestDepartment, assertScopeStorageInstalled, matchDepartment, authorizeRequestScope };
