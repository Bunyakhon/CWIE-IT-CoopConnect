import { apiRequest } from './client.js';
import { teacherRequest } from './teacherProjectAdvisor.api.js';
import { adminRequest } from './superAdmin.api.js';
import { getStudentToken } from '../auth/studentAuthStorage.js';
import { getApplicationAdminToken, getRoleToken } from '../auth/roleAuthStorage.js';

export function submitTeacherAdvisorCompatibilityDecision(id, action, reason, expectedVersion) {
  if (!['accept', 'reject'].includes(action) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    throw Object.assign(Error('ไม่พบรุ่นของคำขอที่เปิดอยู่ กรุณาโหลดข้อมูลล่าสุด'), { status: 400 });
  }
  return teacherRequest(`/api/teachers/project-advisor-requests/${encodeURIComponent(id)}/${action}`, {
    method: 'POST', body: { expected_version: expectedVersion, ...(action === 'reject' ? { reason } : {}) },
  });
}

export function createCoopAdvisingApi(role) {
  const admin = role === 'super_admin', student = role === 'student';
  const getToken = () => admin ? getApplicationAdminToken() : student ? getStudentToken() : getRoleToken('teacher');
  async function request(path, options = {}) {
    const token = getToken();
    if (!token) throw Object.assign(Error('กรุณาเข้าสู่ระบบใหม่'), { status: 401 });
    const result = admin ? await adminRequest('/week5' + path, options)
      : await (student ? apiRequest : teacherRequest)('/api/coop-advising' + path, options);
    if (getToken() !== token) throw Object.assign(Error('สถานะเข้าสู่ระบบเปลี่ยนแล้ว'), { status: 401 });
    if (result?.success !== true || !Object.hasOwn(result, 'data')) throw Object.assign(Error('ข้อมูลตอบกลับไม่สมบูรณ์ กรุณาโหลดใหม่'), { status: 503 });
    return result.data;
  }
  const query = values => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(values || {})) if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
    return params.size ? '?' + params : '';
  };
  return { request, query, getToken };
}
