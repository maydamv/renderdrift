import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { authService } from '../services';
import { getAuthToken, setAuthToken } from '../services/http.js';

interface User {
  id?: number;
  username?: string;
  name: string;
  email: string;
  company?: string | null;
  plan?: string | null;
  role?: 'admin' | 'user';
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (identifier: string, password: string) => Promise<void>;
  register: (data: { username: string; email: string; name: string; password: string; company?: string; plan?: string }) => Promise<void>;
  logout: () => void;
  applyUser: (user: User) => void;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  login: async () => {},
  register: async () => {},
  logout: () => {},
  applyUser: () => {},
});

export function AuthProvider({ children }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      const token = getAuthToken();
      if (!token) {
        setLoading(false);
        return;
      }
      try {
        const res = await authService.me();
        if (!cancelled) setUser(res.user);
      } catch {
        // Stale or invalid token — clear it so the user lands back on /login.
        setAuthToken(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    bootstrap();
    return () => { cancelled = true; };
  }, []);

  const login = useCallback(async (identifier: string, password: string) => {
    const res = await authService.login(identifier, password);
    setAuthToken(res.token);
    setUser(res.user);
  }, []);

  const register = useCallback(async ({ username, email, name, password, company, plan }) => {
    const res = await authService.register({ username, email, name, password, company, plan });
    setAuthToken(res.token);
    setUser(res.user);
  }, []);

  const logout = useCallback(() => {
    // Fire and forget — even if the server call fails we want the client
    // to land in a logged-out state immediately.
    authService.logout().catch(() => { /* ignore */ });
    setAuthToken(null);
    setUser(null);
  }, []);

  const applyUser = useCallback((next: User) => setUser(next), []);

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, applyUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
