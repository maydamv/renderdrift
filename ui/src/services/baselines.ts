import { request } from './http.js';

export const baselinesService = {
  list: (projectId, search = '') => {
    const qs = new URLSearchParams({ project_id: String(projectId) });
    if (search) qs.set('search', search);
    return request(`/api/baselines?${qs.toString()}`);
  },

  delete: (id) =>
    request(`/api/baselines/${id}`, { method: 'DELETE' }),

  deleteAll: (projectId) =>
    request(`/api/baselines?project_id=${projectId}`, { method: 'DELETE' }),
};
