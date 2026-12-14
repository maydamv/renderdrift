import { request } from './http.js';

export const auditService = {
  list: (projectId, limit = 50, offset = 0, action = '', path = '') => {
    const qs = new URLSearchParams({
      project_id: String(projectId),
      limit: String(limit),
      offset: String(offset),
    });
    if (action) qs.set('action', action);
    if (path) qs.set('path', path);
    return request(`/api/audit?${qs.toString()}`);
  },
};
