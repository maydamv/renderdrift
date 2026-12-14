import { request } from './http.js';

export const analyticsService = {
  get: (projectId: number, days = 14) =>
    request(`/api/analytics?project_id=${projectId}&days=${days}`),
};
