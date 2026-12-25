import { apiRequest } from "./client.js";
import { teacherRequest } from "./teacherProjectAdvisor.api.js";

export function loginDepartmentHead(body) {
  return apiRequest("/api/department-head/auth/login", { method: "POST", body, auth: false });
}
export function getCurrentDepartmentHead() {
  return teacherRequest("/api/department-head/me");
}
export function getHeadCoopRequests({ status = "department_head_review", offset = 0, limit = 26 } = {}) {
  return teacherRequest(`/api/department-head/coop-requests?${new URLSearchParams({ status, offset, limit })}`);
}
export function getHeadCoopRequest(id) {
  return teacherRequest(`/api/department-head/coop-requests/${encodeURIComponent(id)}`);
}
export const getHeadBulkApproval = () => teacherRequest('/api/department-head/coop-requests/bulk-approval');
export const approveHeadBulk = expected_revision => teacherRequest('/api/department-head/coop-requests/bulk-approval', { method: 'POST', body: { expected_revision } });
export function decideHeadCoopRequest(id, decision, reason) {
  if (!["approve", "reject"].includes(decision)) throw new Error("Unsupported decision");
  return teacherRequest(`/api/department-head/coop-requests/${encodeURIComponent(id)}/${decision}`, { method: "POST", body: decision === "reject" ? { reason } : {} });
}

export function getHeadTeachers({ q, major, majorState, status, page = 1, pageSize = 10 } = {}) {
  const query = new URLSearchParams({ page, pageSize });
  for (const [key, value] of Object.entries({ q, major, majorState, status })) {
    if (typeof value === 'string' && value.trim()) query.set(key, value.trim());
  }
  // Department scope is derived from the live Head account by the backend.
  return teacherRequest(`/api/department-head/teachers?${query}`);
}

export const getHeadTeacher = id => teacherRequest(`/api/department-head/teachers/${encodeURIComponent(id)}`);

export function updateHeadTeacher(id, changes, version) {
  const body = Object.fromEntries(['first_name', 'last_name', 'first_name_en', 'last_name_en', 'academic_title', 'major']
    .filter(key => Object.hasOwn(changes, key)).map(key => [key, changes[key]]));
  return teacherRequest(`/api/department-head/teachers/${encodeURIComponent(id)}`, { method: 'PATCH', body, version });
}

export function getHeadTeacherOptions() {
  return teacherRequest('/api/department-head/me/profile-options');
}

export function getHeadTeacherSummary() {
  return teacherRequest('/api/department-head/teachers/summary');
}

export function getHeadTeacherImage(id, { signal } = {}) {
  return teacherRequest(`/api/department-head/teachers/${encodeURIComponent(id)}/profile-image`, { responseType: 'blob', signal });
}
