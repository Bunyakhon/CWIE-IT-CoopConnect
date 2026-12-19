import { apiRequest } from './client.js';
import { getStudentToken } from '../auth/studentAuthStorage.js';
import { getRoleToken, getApplicationAdminToken } from '../auth/roleAuthStorage.js';

export function finalExamClient(role, request = apiRequest) {
  const getToken = role === 'student' ? getStudentToken : role === 'admin' ? getApplicationAdminToken
    : () => getRoleToken(role === 'teacher' ? 'teacher' : 'department_staff');
  async function call(path, options = {}) {
    const token = getToken();
    if (!token) throw Object.assign(Error('กรุณาเข้าสู่ระบบใหม่'), { status: 401 });
    const { version, ...config } = options;
    const changed = () => Object.assign(Error('เซสชันเปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่'), { status: 401 });
    try {
      const result = await request(`/api/coop-final-exams${path}`, { ...config, auth: false,
        headers: { Authorization: `Bearer ${token}`, ...(version === undefined ? {} : { 'If-Match': `"${version}"` }) } });
      if (getToken() !== token) throw changed();
      if (result?.success !== true) throw Error('รูปแบบข้อมูลตารางสอบไม่ถูกต้อง');
      return result;
    } catch (error) { if (getToken() !== token) throw changed(); throw error; }
  }
  async function list(path, page, filters, signal) {
    const params = new URLSearchParams({ page: String(page), ...filters });
    const result = await call(`${path}?${params}`, { signal });
    if (result.page !== page || typeof result.has_next !== 'boolean' || !Array.isArray(result.data)) throw Error('รูปแบบรายการตารางสอบไม่ถูกต้อง');
    return result;
  }
  async function detail(path, options) {
    const { data } = await call(path, options);
    if (!data || !Number.isSafeInteger(data.version) || data.version < 0 || (data.schedule?.version ?? 0) !== data.version)
      throw Error('ไม่พบเวอร์ชันตารางสอบที่ตรวจสอบได้');
    return data;
  }
  const studentPath = id => `/manage/students/${encodeURIComponent(id)}`;
  return { getToken,
    students: (page, search, signal) => list('/manage/students', page, { search }, signal),
    teachers: (page, search, signal) => list('/manage/teachers', page, { search }, signal),
    schedules: (page, review, signal) => list('/manage/schedules', page, review ? { review: 'required' } : {}, signal),
    history: (id, page, signal) => list(`${studentPath(id)}/history`, page, {}, signal),
    detail: (id, signal) => detail(studentPath(id), { signal }),
    own: signal => detail('/me', { signal }),
    assignments: (page, signal) => list('/teacher/me', page, {}, signal),
    save: (id, version, body) => detail(`${studentPath(id)}/schedule`, { method: 'PUT', version, body }),
    cancel: (id, version, reason) => detail(`${studentPath(id)}/cancel`, { method: 'POST', version, body: { reason } }),
  };
}
