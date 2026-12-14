import { request } from './http.js';

export const dashboardService = {
  summary: (projectId: number | null) => {
    const qs = projectId ? `?project_id=${projectId}` : '';
    return request(`/api/dashboard/summary${qs}`);
  },
};
