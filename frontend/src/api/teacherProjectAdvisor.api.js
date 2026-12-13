import { apiRequest } from "./client.js";
import { getRoleToken } from "../auth/roleAuthStorage.js";

export const TEACHER_TOKEN_KEY = "teacherToken";

export async function teacherRequest(path, options = {}) {
  const { version, ...requestOptions } = options;
  const token = getRoleToken("teacher");
  const changed = () => Object.assign(new Error("สถานะเข้าสู่ระบบเปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่"), { status: 401 });
  if (!token) throw changed();
  try {
    const result = await apiRequest(path, { ...requestOptions, auth: false, headers: { ...(version ? { 'If-Match': version } : {}), Authorization: `Bearer ${token}` } });
    if (getRoleToken("teacher") !== token) throw changed();
    return result;
  } catch (error) {
    if (getRoleToken("teacher") !== token) throw changed();
    throw error;
  }
}

export function loginTeacher(body) {
  return apiRequest("/api/teachers/auth/login", { method: "POST", body, auth: false });
}

export function getCurrentTeacher() {
  return teacherRequest("/api/teachers/me");
}

function listQuery({ status = 'all', offset = 0, page_size, limit, ...filters } = {}) {
  return new URLSearchParams({ ...(status === 'all' ? {} : { status }), offset,
    ...(page_size !== undefined ? { page_size, ...(limit !== undefined ? { limit } : {}) } : { limit: limit ?? 10 }), ...filters });
}
export function getTeacherAdvisorRequests(query = {}) {
  return teacherRequest(`/api/teachers/project-advisor-requests?${listQuery(query)}`);
}

export const getTeacherAdvisorRequest = id => teacherRequest(`/api/teachers/project-advisor-requests/${encodeURIComponent(id)}`);

export function decideTeacherAdvisorRequest(id, decision, reason) {
  return teacherRequest(`/api/teachers/project-advisor-requests/${encodeURIComponent(id)}/${decision}`, {
    method: "POST", body: decision === "reject" ? { reason } : {},
  });
}

export function getTeacherCoopRequests(query = {}) {
  return teacherRequest(`/api/teachers/coop-requests?${listQuery(query)}`);
}

export function getTeacherCoopRequest(id) {
  return teacherRequest(`/api/teachers/coop-requests/${encodeURIComponent(id)}`);
}

export function decideTeacherCoopRequest(id, decision, reason) {
  if (!["approve", "reject"].includes(decision)) throw new Error("Unsupported decision");
  return teacherRequest(`/api/teachers/coop-requests/${encodeURIComponent(id)}/${decision}`, {
    method: "POST", body: decision === "reject" ? { reason } : {},
  });
}
