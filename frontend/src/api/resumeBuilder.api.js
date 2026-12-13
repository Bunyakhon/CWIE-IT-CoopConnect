import { apiRequest } from './client.js';
const base = '/api/student-resumes';
export const resumeBuilderApi = {
  list: query => apiRequest(`${base}?${new URLSearchParams(query)}`),
  get: id => apiRequest(`${base}/${id}`),
  create: data => apiRequest(base, { method: 'POST', body: data }),
  save: (id, data) => apiRequest(`${base}/${id}`, { method: 'PATCH', body: data }),
  duplicate: (resume, operationId) => apiRequest(`${base}/${resume.id}/duplicate`, { method: 'POST', body: { id: operationId || crypto.randomUUID(), version: resume.version } }),
  remove: resume => apiRequest(`${base}/${resume.id}`, { method: 'DELETE', body: { version: resume.version, confirmed: true, expected_selected_version: resume.is_matching ? resume.selected_version : null } }),
  select: (resume, expectedFileVersion) => apiRequest(`${base}/${resume.id}/select`, { method: 'POST', body: { version: resume.version, confirmed: true, expected_file_version: expectedFileVersion } }),
  autofill: () => apiRequest(`${base}/autofill`),
  preview: async (data, signal, photo) => {
    let body = data;
    if (photo) { body = new FormData(); body.append('draft', JSON.stringify(data)); body.append('photo', photo); }
    try { return await apiRequest(`${base}/preview`, { method: 'POST', body, responseType: 'blob', signal }); }
    catch (error) {
      // Axios returns JSON errors as Blob too when the requested response is PDF.
      if (error.data instanceof Blob && error.data.size < 65536) {
        try { error.data = JSON.parse(await error.data.text()); } catch { /* Retain transport error. */ }
      }
      throw error;
    }
  },
  photoPreview: id => apiRequest(`${base}/${id}/photo`, { responseType: 'blob' }),
  download: resume => apiRequest(`${base}/${resume.id}/download?${new URLSearchParams({ version: resume.version })}`, { responseType: 'blob' }),
  photo: (resume, photo) => { const body = new FormData(); body.append('version', String(resume.version)); body.append('photo', photo); return apiRequest(`${base}/${resume.id}/photo`, { method: 'POST', body }); },
};
