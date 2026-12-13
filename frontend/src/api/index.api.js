import { apiRequest } from './client.js';

export const getIndexSession = (token, signal) => apiRequest('/api/auth/session', {
  auth: false, headers: { Authorization: `Bearer ${token}` }, signal,
});
export const getPublicJobs = (params, signal) => apiRequest('/api/public/jobs', { auth: false, params, signal });
export const getPublicJobOptions = () => apiRequest('/api/public/jobs/options', { auth: false });
