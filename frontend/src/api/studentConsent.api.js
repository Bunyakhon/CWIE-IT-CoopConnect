import { apiRequest } from './client.js';
import { getStudentToken } from '../auth/studentAuthStorage.js';
import { getRoleToken, getApplicationAdminToken } from '../auth/roleAuthStorage.js';
export function consentApi(role, studentId) {
  const getToken = role === 'student' ? getStudentToken : role === 'admin' ? getApplicationAdminToken : () => getRoleToken(role === 'staff' ? 'department_staff' : 'teacher');
  const prefix = '/api/student-documents/' + (role === 'student' ? 'me' : `${role}/students${studentId ? '/' + encodeURIComponent(studentId) : ''}`);
  return { getToken, async request(path = '', options = {}) {
    const token = getToken(), changed = () => Object.assign(Error('สถานะเข้าสู่ระบบเปลี่ยนแล้ว กรุณาเปิดเอกสารใหม่'), { status: 401 });
    if (!token) throw changed();
    try {
      const result = await apiRequest(prefix + path, { ...options, auth: false, headers: { Authorization: `Bearer ${token}` } });
      if (getToken() !== token) throw changed(); return result;
    } catch (e) {
      if (getToken() !== token) throw changed();
      if (e.data instanceof Blob || e.data instanceof ArrayBuffer) {
        try { const raw = e.data instanceof Blob ? await e.data.text() : new TextDecoder().decode(e.data); const payload = JSON.parse(raw); if (typeof payload.message === 'string') { e.message = payload.message; e.data = payload; } } catch { /* Use bounded shared error. */ }
      }
      throw e;
    }
  } };
}
