import { request } from './http.js';

export const runsService = {
  list: (projectId, limit = 20, offset = 0, status = '') => {
    const qs = new URLSearchParams({
      project_id: String(projectId),
      limit: String(limit),
      offset: String(offset),
    });
    if (status) qs.set('status', status);
    return request(`/api/runs?${qs.toString()}`);
  },

  get: (id) =>
    request(`/api/runs/${id}`),

  getPages: (id) =>
    request(`/api/runs/${id}/pages`),

  create: (projectId, trigger = 'manual', mode = 'full', pathSegment = null) =>
    request('/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        trigger,
        mode,
        path_segment: pathSegment,
      }),
    }),

  cancel: (runId) =>
    request(`/api/runs/${runId}/cancel`, { method: 'POST', body: '{}' }),

  delete: (runId) =>
    request(`/api/runs/${runId}`, { method: 'DELETE' }),

  deleteAll: (projectId) =>
    request(`/api/runs?project_id=${projectId}`, { method: 'DELETE' }),

  approvePage: (runId: any, pageResultId: any, reason?: string) =>
    request(`/api/runs/${runId}/pages/${pageResultId}/approve`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  rejectPage: (runId: any, pageResultId: any, reason?: string) =>
    request(`/api/runs/${runId}/pages/${pageResultId}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
};
