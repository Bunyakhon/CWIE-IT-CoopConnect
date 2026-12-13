// Resolve a live principal before applying this baseline. System administration
// permissions remain explicit assignments; business ownership rules still apply.
const STAFF_PERMISSIONS = Object.freeze(['companies.read', 'companies.manage', 'companies.delete',
  'job-postings.review', 'job-postings.delete', 'job-postings.withdraw',
  'coop-prerequisite-catalog.IT.manage', 'coop-prerequisite-catalog.INE.manage',
  'coop-search.read', 'topic-exams.manage', 'student-consent-documents.read']);
function resolvePermissions(principal, role) {
  if (principal?.is_active !== true) return [];
  const assigned = Array.isArray(principal.permissions) ? principal.permissions : [];
  return [...new Set(['department_staff', 'super_admin'].includes(role)
    ? [...(role === 'super_admin' ? assigned : []), ...STAFF_PERMISSIONS] : assigned)];
}
function hasPermission(assignments, permission) {
  return Array.isArray(assignments) && assignments.includes(permission);
}

function assignedPermissions(assignments, allowlist) {
  return allowlist.filter(permission => hasPermission(assignments, permission));
}

module.exports = { hasPermission, assignedPermissions, resolvePermissions, STAFF_PERMISSIONS };
