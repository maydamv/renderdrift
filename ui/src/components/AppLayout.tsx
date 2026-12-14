import React from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { LogoLockup } from './BrandLogo.jsx';

const NAV_ITEMS = [
  { label: 'Runs', to: '/app/runs' },
  { label: 'Analytics', to: '/app/analytics' },
  { label: 'Baselines', to: '/app/baselines' },
  { label: 'Projects', to: '/app/projects' },
  { label: 'Audit', to: '/app/audit' },
];

/**
 * Persistent application shell: the sidebar stays mounted across navigation
 * and only the <Outlet/> content on the right re-renders. The user block at
 * the bottom deep-links into profile / team settings.
 */
export function AppLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const initial = (user?.name || 'U').charAt(0).toUpperCase();

  return (
    <div className="app-shell">
      <aside className="app-sidebar">
        <NavLink to="/app/runs" className="app-brand" aria-label="Renderdrift">
          <LogoLockup mark={26} />
        </NavLink>

        <nav className="app-nav" aria-label="Primary">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.label}
              to={item.to}
              className={({ isActive }) => `app-nav-link ${isActive ? 'active' : ''}`}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        {user && (
          <div className="app-sidebar-footer">
            <a
              className="app-support"
              href="https://github.com/maydamv/renderdrift/issues/new"
              target="_blank"
              rel="noreferrer"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 8.5 8.5 0 0 1-3.9-.9L3 21l1.9-5.6A8.5 8.5 0 0 1 12.5 3 8.38 8.38 0 0 1 21 11.5z" />
              </svg>
              <span className="app-support-label">Get help on GitHub</span>
            </a>
            <NavLink
              to="/app/settings"
              className={({ isActive }) => `app-user ${isActive ? 'active' : ''}`}
              title="Profile & team settings"
            >
              <span className="user-avatar">{initial}</span>
              <div>
                <strong>{user.name}</strong>
                <span>{user.role === 'admin' ? 'Admin' : 'Member'}</span>
              </div>
            </NavLink>
            <button
              className="app-logout"
              onClick={() => { logout(); navigate('/', { replace: true }); }}
            >
              Log out
            </button>
          </div>
        )}
      </aside>

      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}
