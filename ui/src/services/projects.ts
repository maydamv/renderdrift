import { request } from './http.js';

export const projectsService = {
  list: () => request('/api/projects'),

  get: (id) => request(`/api/projects/${id}`),

  create: ({ name, base_url, sitemap_url, slug }: { name: string; base_url: string; sitemap_url?: string; slug?: string }) =>
    request('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ name, base_url, sitemap_url, slug }),
    }),

  update: (id, patch) =>
    request(`/api/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  delete: (id) =>
    request(`/api/projects/${id}`, { method: 'DELETE' }),

  discover: (id) =>
    request(`/api/projects/${id}/discover`, { method: 'POST', body: '{}' }),

  getCategories: (id, { refresh = false } = {}) =>
    request(`/api/projects/${id}/sitemap/categories${refresh ? '?refresh=1' : ''}`),
};
