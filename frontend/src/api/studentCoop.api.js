import { apiRequest } from "./client.js";
import { getStudentToken } from "../auth/studentAuthStorage.js";

export const getMyCompanyEvaluation = () => apiRequest("/api/student-coop/company-evaluation");
export const saveMyCompanyEvaluation = evaluation => apiRequest("/api/student-coop/company-evaluation", { method: "PUT", body: evaluation });

// Bind queued requests to the session that owns the displayed Student snapshot. Never
// let the Axios interceptor substitute a later account's token.
function projectRequest(path, { sessionToken = getStudentToken(), ...options } = {}) {
  if (!sessionToken || sessionToken !== getStudentToken()) return Promise.reject(Object.assign(new Error("สถานะเข้าสู่ระบบเปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่"), { status: 401 }));
  return apiRequest(path, { ...options, auth: false, studentSessionToken: sessionToken, headers: { ...options.headers, Authorization: `Bearer ${sessionToken}` } });
}
export const getMyCoopProject = options => projectRequest("/api/student-coop/project", options);
export const getMyProjectPartners = options => projectRequest("/api/student-coop/project/partners", options);
const partnerBase = '/api/student-coop/project';
export const searchProjectPartners = (search, page, options) => projectRequest(`${partnerBase}/partner-candidates?${new URLSearchParams({ search, page, limit: 10 })}`, options);
export const getProjectPartnerInvitations = (direction, page, options) => projectRequest(`${partnerBase}/partner-invitations?${new URLSearchParams({ direction, page, limit: 10 })}`, options);
export const inviteProjectPartner = (target_id, expected_project_version, options) => projectRequest(`${partnerBase}/partner-invitations`, { ...options, method: 'POST', body: { target_id, expected_project_version } });
export function respondToProjectPartnerInvitation(id, action, body, options) {
  if (!['accept', 'reject', 'cancel'].includes(action)) throw new TypeError('Unsupported invitation action');
  return projectRequest(`${partnerBase}/partner-invitations/${encodeURIComponent(id)}/${action}`, { ...options, method: 'POST', body });
}
export const saveMyCoopProject = (topic, expectedTopic, options) => projectRequest("/api/student-coop/project", { ...options, method: "PUT", body: { topic, expected_topic: expectedTopic } });
export const getMyProjectAdvisorRequest = options => projectRequest("/api/student-coop/project-advisor-request", options);
export const getProjectAdvisorTeachers = options => projectRequest("/api/student-coop/project-advisors", options);
export function projectAdvisorExpectedPending(request) {
  if (request?.status === "none" && request.id === null) return null;
  const hasRequestId = typeof request?.id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(request.id);
  if (request?.status === "rejected" && hasRequestId) return null;
  if (request?.status === "pending" && hasRequestId && Number.isSafeInteger(request.version) && request.version > 0) {
    return { id: request.id, version: request.version };
  }
  return undefined;
}
export function requestMyProjectAdvisor(teacherId, displayedRequest, options) {
  const expected_pending = projectAdvisorExpectedPending(displayedRequest);
  if (expected_pending === undefined) {
    throw Object.assign(new Error("กรุณาโหลดสถานะคำขออาจารย์ล่าสุดก่อนส่ง"), { status: 400, data: { code: "ADVISOR_INVALID_INPUT" } });
  }
  return projectRequest("/api/student-coop/project-advisor-request", { ...options, method: "POST", body: { teacher_id: teacherId, expected_pending } });
}
export const getStudentMentorSnapshot = options => projectRequest("/api/mentors/me", { ...options, headers: { "Cache-Control": "no-cache" } });
export const createStudentMentor = (body, options) => projectRequest("/api/mentors", { ...options, method: "POST", body });
export const updateStudentMentor = (body, { id, profile_version }, options) => projectRequest("/api/mentors/me", {
  ...options, method: "PUT", body: { ...body, mentor_id: id, expected_version: profile_version },
});
export const deleteStudentMentor = ({ id, profile_version }, options) => projectRequest("/api/mentors/me", {
  ...options, method: "DELETE", body: { mentor_id: id, expected_version: profile_version },
});
export function resendStudentMentorVerification({ id, profile_version }, options) {
  return projectRequest("/api/mentors/me/verification-link", {
    ...options, method: "POST", body: { mentor_id: id, expected_version: profile_version },
  });
}
async function projectAdvisorLifecycleRequest(id, action, options) {
  const result = await projectRequest(`/api/coop-advising/requests/${encodeURIComponent(id)}${action}`, options);
  if (result?.success !== true || !result.data) throw Object.assign(new Error("ข้อมูลตอบกลับไม่สมบูรณ์"), { status: 503 });
  return result.data;
}
export const getMyProjectAdvisorLifecycle = (id, options) => projectAdvisorLifecycleRequest(id, "", options);
export const confirmMyProjectAdvisor = (id, version, options) => projectAdvisorLifecycleRequest(id, "/student-confirm", { ...options, method: "POST", body: { expected_version: version } });
export const getMyCoopProjectFiles = options => projectRequest("/api/student-coop/project-files", options);
export function uploadMyCoopProjectFile(category, file, options) {
  if (!["project-book", "poster"].includes(category)) throw new Error("ประเภทไฟล์ไม่ถูกต้อง");
  const data = new FormData();
  data.append("file", file);
  return projectRequest(`/api/student-coop/${category}`, { ...options, method: "POST", body: data });
}
export const previewMyCoopProjectFile = (id, options) => projectRequest(`/api/student-coop/project-files/${encodeURIComponent(id)}/preview`, { ...options, responseType: "blob" });
export const getMyProjectLink = (category, options) => projectRequest(`/api/student-coop/project-links/${encodeURIComponent(category)}`, options);
export const saveMyProjectLink = (category, url, version, options) => projectRequest(`/api/student-coop/project-links/${encodeURIComponent(category)}`, { ...options, method: "PUT", body: { document_url: url }, headers: { 'If-Match': `"${version}"` } });
