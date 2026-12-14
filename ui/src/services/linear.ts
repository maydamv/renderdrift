import { request } from './http.js';

export const linearService = {
  createIssue: (runId: any, pageResultId: any, { title, description, priority }: any = {}) =>
    request(`/api/runs/${runId}/pages/${pageResultId}/linear-issue`, {
      method: 'POST',
      body: JSON.stringify({ title, description, priority }),
    }),

  unlinkIssue: (runId, pageResultId) =>
    request(`/api/runs/${runId}/pages/${pageResultId}/linear-issue`, { method: 'DELETE' }),
};
