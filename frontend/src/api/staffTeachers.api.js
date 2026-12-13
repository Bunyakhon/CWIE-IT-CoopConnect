import { staffRequest } from './staffDocuments.api.js';

export function getStaffTeachers({ q, major, status, page = 1, pageSize = 10, limit, offset } = {}) {
  const query = new URLSearchParams(limit !== undefined || offset !== undefined ? { limit: limit ?? 25, offset: offset ?? 0 } : { page, pageSize });
  for (const [key, value] of Object.entries({ q, major, status })) {
    if (typeof value === 'string' && value.trim()) query.set(key, value.trim());
  }
  return staffRequest(`/api/staff/teachers?${query}`);
}
export const getStaffTeacher = id => staffRequest(`/api/staff/teachers/${encodeURIComponent(id)}`);
export const getStaffTeacherOptions = () => staffRequest('/api/staff/teachers/options');
export const getStaffTeacherSummary = () => staffRequest('/api/staff/teachers/summary');
export const getStaffTeacherImage = (id, options = {}) => staffRequest(`/api/staff/teachers/${encodeURIComponent(id)}/profile-image`, { ...options, responseType: 'blob' });
export const createStaffTeacher = body => staffRequest('/api/staff/teachers', { method: 'POST', body });
export const updateStaffTeacher = (id, body) => staffRequest(`/api/staff/teachers/${encodeURIComponent(id)}`, { method: 'PATCH', body });
export const deactivateStaffTeacher = id => staffRequest(`/api/staff/teachers/${encodeURIComponent(id)}/deactivate`, { method: 'PATCH', body: {} });
export const resetStaffTeacherPassword = id => staffRequest(`/api/staff/teachers/${encodeURIComponent(id)}/reset-password`, { method: 'POST', body: {} });

export const getStaffTeacherLifecycle = id => staffRequest(`/api/staff/teachers/${encodeURIComponent(id)}/lifecycle`);
export const reactivateStaffTeacher = id => staffRequest(`/api/staff/teachers/${encodeURIComponent(id)}/reactivate`, { method: 'PATCH', body: {} });
export const getStaffTeacherDeletionPlan = id => staffRequest(`/api/staff/teachers/${encodeURIComponent(id)}/deletion-plan`);
export const deleteStaffTeacher = (id, confirmText) => staffRequest(`/api/staff/teachers/${encodeURIComponent(id)}`, { method: 'DELETE', body: { confirm_text: confirmText } });
