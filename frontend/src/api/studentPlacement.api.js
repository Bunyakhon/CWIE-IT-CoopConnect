import { apiRequest } from './client.js';
import { getStudentToken } from '../auth/studentAuthStorage.js';
export async function studentPlacementRequest(path, options = {}) {
  const token = getStudentToken();
  const changed = () => Object.assign(Error('สถานะเข้าสู่ระบบเปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่'), { status: 401 });
  if (!token) throw changed();
  try {
    const result = await apiRequest(path, { ...options, auth: false, studentSessionToken: token,
      headers: { ...options.headers, Authorization: `Bearer ${token}` } });
    if (token !== getStudentToken()) throw changed(); return result;
  } catch (error) { if (token !== getStudentToken()) throw changed(); throw error; }
}
