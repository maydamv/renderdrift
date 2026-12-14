const TOKEN_KEY = 'visual-qa.authToken';

export function getAuthToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}

export function setAuthToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* ignore */ }
}

export async function request(path: string, options: any = {}) {
  const headers: Record<string, string> = { ...options.headers };
  if (options.body) {
    headers['Content-Type'] = 'application/json';
  }
  const token = getAuthToken();
  if (token && !headers['Authorization']) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(path, { ...options, headers });

  // The API now requires a session on every data route. A 401 outside the
  // auth endpoints means the token expired or was revoked: drop it and send
  // the user back to the login screen instead of rendering empty pages.
  if (res.status === 401 && token && !path.startsWith('/api/auth/')) {
    setAuthToken(null);
    if (window.location.pathname !== '/login') window.location.assign('/login');
  }

  if (!res.ok) {
    // Session expired or revoked while inside the app: send the user back
    // to login instead of surfacing a raw 401 on every panel.
    if (res.status === 401 && token && window.location.pathname.startsWith('/app')) {
      setAuthToken(null);
      window.location.assign('/login');
    }
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `HTTP ${res.status}`);
  }

  return res.json();
}
