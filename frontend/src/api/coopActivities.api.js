import { apiRequest } from './client.js';
import { staffRequest } from './staffDocuments.api.js';
const root = '/api/coop-activities';
async function activityRequest(path, options) {
  try { return await staffRequest(path, options); }
  catch (error) {
    if (!error.status && ['ECONNABORTED','ETIMEDOUT'].includes(error.code)) error.message = 'การเชื่อมต่อปฏิทินใช้เวลานานเกินไป กรุณาลองอีกครั้ง';
    else if (!error.status) error.message = 'เชื่อมต่อระบบปฏิทินไม่ได้ กรุณาตรวจว่า Backend พร้อมใช้งานและตั้งค่า API ถูกต้อง แล้วลองอีกครั้ง';
    throw error;
  }
}
export const listActivities = (query, staff = false) => (staff ? activityRequest : apiRequest)(`${root}/${staff ? 'staff' : 'student'}?${new URLSearchParams(query)}`);
export const getActivity = (id, staff = false) => (staff ? activityRequest : apiRequest)(`${root}/${staff ? 'staff' : 'student'}/${encodeURIComponent(id)}`);
export const createActivity = body => activityRequest(`${root}/staff`, { method: 'POST', body });
export const editActivity = (id, body) => activityRequest(`${root}/staff/${encodeURIComponent(id)}`, { method: 'PUT', body });
export const cancelActivity = (id, body) => activityRequest(`${root}/staff/${encodeURIComponent(id)}/cancel`, { method: 'POST', body });
export const deleteActivity = (id, body) => activityRequest(`${root}/staff/${encodeURIComponent(id)}`, { method: 'DELETE', body });
export const ensureActivityGroups = academic_year => activityRequest(`${root}/staff/groups/automatic`, { method:'POST', body:{academic_year} });
export const getActivityHistory = query => activityRequest(`${root}/staff/history?${new URLSearchParams(query)}`);
export const getActivitySchedule = (query = {}, staff = false) => (staff ? activityRequest : apiRequest)(`${root}/${staff ? 'staff' : 'student'}/schedule?${new URLSearchParams(query)}`);
export const getPublicActivitySchedule = (query = {}) => apiRequest(`/api/public/coop-activities/schedule?${new URLSearchParams(query)}`, { auth: false });
export const saveActivityGroup = (id, body) => activityRequest(`${root}/staff/groups${id ? '/' + encodeURIComponent(id) : ''}`, { method: id ? 'PUT' : 'POST', body });
export const deleteActivityGroup = (id, version) => activityRequest(`${root}/staff/groups/${encodeURIComponent(id)}`, {method:'DELETE',body:{version}});
