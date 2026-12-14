import { request } from './http.js';

export const sitemapService = {
  getCategories: (projectId, { refresh = false } = {}) =>
    request(`/api/projects/${projectId}/sitemap/categories${refresh ? '?refresh=1' : ''}`),
};
