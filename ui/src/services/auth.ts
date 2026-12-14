import { request } from './http.js';

export const authService = {
  login: (identifier: string, password: string) =>
    request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    }),

  register: (data: { username: string; email: string; name: string; password: string; company?: string; plan?: string }) =>
    request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  logout: () =>
    request('/api/auth/logout', { method: 'POST', body: '{}' }),

  me: () =>
    request('/api/auth/me'),

  updateProfile: (data: { name?: string; company?: string; currentPassword?: string; newPassword?: string }) =>
    request('/api/auth/me', { method: 'PATCH', body: JSON.stringify(data) }),

  listUsers: () =>
    request('/api/auth/users'),

  createUser: (data: { username: string; email: string; name: string; password: string; role: 'admin' | 'user' }) =>
    request('/api/auth/users', { method: 'POST', body: JSON.stringify(data) }),

  updateUser: (id: number, data: { role?: 'admin' | 'user'; name?: string }) =>
    request(`/api/auth/users/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),

  deleteUser: (id: number) =>
    request(`/api/auth/users/${id}`, { method: 'DELETE' }),
};
