import React, { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { authService } from '../services';
import { useModal } from '../components/Modal.jsx';
import { Select } from '../components/Select.jsx';

interface TeamUser {
  id: number;
  username: string;
  email: string;
  name: string;
  role: 'admin' | 'user';
  company: string | null;
  plan: string | null;
  created_at: string;
}

const EMPTY_NEW_USER = {
  name: '',
  username: '',
  email: '',
  password: '',
  role: 'user' as 'admin' | 'user',
};

export function Settings() {
  const { user, applyUser } = useAuth();
  const modal = useModal();
  const isAdmin = user?.role === 'admin';

  // ── Profile form ────────────────────────────────────────────
  const [name, setName] = useState(user?.name || '');
  const [company, setCompany] = useState(user?.company || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  // ── Team management ─────────────────────────────────────────
  const [team, setTeam] = useState<TeamUser[]>([]);
  const [teamLoading, setTeamLoading] = useState(isAdmin);
  const [newUser, setNewUser] = useState(EMPTY_NEW_USER);
  const [creating, setCreating] = useState(false);
  const [teamMsg, setTeamMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  useEffect(() => {
    setName(user?.name || '');
    setCompany(user?.company || '');
  }, [user?.name, user?.company]);

  const loadTeam = () => {
    if (!isAdmin) return;
    setTeamLoading(true);
    authService.listUsers()
      .then((res) => setTeam(res.users || []))
      .catch(() => setTeam([]))
      .finally(() => setTeamLoading(false));
  };

  useEffect(() => { loadTeam(); /* eslint-disable-next-line */ }, [isAdmin]);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);

    const payload: any = {};
    if (name.trim() && name.trim() !== user?.name) payload.name = name.trim();
    if ((company || '') !== (user?.company || '')) payload.company = company;
    if (newPassword) {
      payload.currentPassword = currentPassword;
      payload.newPassword = newPassword;
    }
    if (Object.keys(payload).length === 0) {
      setProfileMsg({ tone: 'bad', text: 'Nothing to update.' });
      return;
    }

    setSavingProfile(true);
    try {
      const res = await authService.updateProfile(payload);
      applyUser(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setProfileMsg({ tone: 'ok', text: 'Profile updated.' });
    } catch (err: any) {
      setProfileMsg({ tone: 'bad', text: err.message || 'Update failed.' });
    } finally {
      setSavingProfile(false);
    }
  };

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeamMsg(null);
    setCreating(true);
    try {
      await authService.createUser({
        name: newUser.name.trim(),
        username: newUser.username.trim(),
        email: newUser.email.trim(),
        password: newUser.password,
        role: newUser.role,
      });
      setNewUser(EMPTY_NEW_USER);
      setTeamMsg({ tone: 'ok', text: 'Teammate added.' });
      loadTeam();
    } catch (err: any) {
      setTeamMsg({ tone: 'bad', text: err.message || 'Could not add user.' });
    } finally {
      setCreating(false);
    }
  };

  const changeRole = async (target: TeamUser, role: 'admin' | 'user') => {
    if (role === target.role) return;
    try {
      await authService.updateUser(target.id, { role });
      loadTeam();
    } catch (err: any) {
      modal.alert({ title: 'Could not update role', message: err.message });
    }
  };

  const removeUser = async (target: TeamUser) => {
    const ok = await modal.confirm({
      title: 'Remove teammate',
      message: `Remove ${target.name} (@${target.username}) from the team? This deletes their account and revokes access.`,
      confirmLabel: 'Remove',
      cancelLabel: 'Keep',
      danger: true,
    });
    if (!ok) return;
    try {
      await authService.deleteUser(target.id);
      loadTeam();
    } catch (err: any) {
      modal.alert({ title: 'Could not remove user', message: err.message });
    }
  };

  return (
    <>
      <header className="page-header">
        <div>
          <span className="page-eyebrow">Account</span>
          <h1>Settings</h1>
          <p className="page-subtitle">
            Manage your profile{isAdmin ? ' and the people on your team.' : '.'}
          </p>
        </div>
      </header>

      <div className="container settings-grid">
        {/* ── Profile ── */}
        <section className="card settings-card">
          <div className="settings-card-head">
            <h2>Profile</h2>
            <span>How you appear across Renderdrift</span>
          </div>

          <form className="settings-form" onSubmit={saveProfile}>
            <div className="form-grid-2">
              <label className="field">
                <span>Username</span>
                <input value={user?.username || ''} disabled />
              </label>
              <label className="field">
                <span>Email</span>
                <input value={user?.email || ''} disabled />
              </label>
            </div>

            <div className="form-grid-2">
              <label className="field">
                <span>Display name</span>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
              </label>
              <label className="field">
                <span>Company / team</span>
                <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Optional" />
              </label>
            </div>

            <div className="settings-divider"><span>Change password</span></div>

            <div className="form-grid-2">
              <label className="field">
                <span>Current password</span>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="••••••••"
                />
              </label>
              <label className="field">
                <span>New password</span>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                />
              </label>
            </div>

            <div className="settings-form-footer">
              {profileMsg && <span className={`settings-msg tone-${profileMsg.tone}`}>{profileMsg.text}</span>}
              <button className="btn btn-primary" disabled={savingProfile}>
                {savingProfile ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        </section>

        {/* ── Team (admin only) ── */}
        {isAdmin && (
          <section className="card settings-card">
            <div className="settings-card-head">
              <h2>Team</h2>
              <span>{team.length} {team.length === 1 ? 'member' : 'members'}</span>
            </div>

            <form className="settings-form settings-invite" onSubmit={createUser}>
              <div className="form-grid-2">
                <label className="field">
                  <span>Name</span>
                  <input
                    value={newUser.name}
                    onChange={(e) => setNewUser((u) => ({ ...u, name: e.target.value }))}
                    placeholder="Jane Doe"
                    required
                  />
                </label>
                <label className="field">
                  <span>Username</span>
                  <input
                    value={newUser.username}
                    onChange={(e) => setNewUser((u) => ({ ...u, username: e.target.value }))}
                    placeholder="jane"
                    required
                  />
                </label>
              </div>
              <div className="form-grid-2">
                <label className="field">
                  <span>Email</span>
                  <input
                    type="email"
                    value={newUser.email}
                    onChange={(e) => setNewUser((u) => ({ ...u, email: e.target.value }))}
                    placeholder="jane@company.com"
                    required
                  />
                </label>
                <label className="field">
                  <span>Temporary password</span>
                  <input
                    type="text"
                    value={newUser.password}
                    onChange={(e) => setNewUser((u) => ({ ...u, password: e.target.value }))}
                    placeholder="At least 8 characters"
                    required
                  />
                </label>
              </div>
              <div className="settings-form-footer">
                <div className="settings-role-pick">
                  <span>Role</span>
                  <Select
                    value={newUser.role}
                    onChange={(v) => setNewUser((u) => ({ ...u, role: v as 'admin' | 'user' }))}
                    options={[
                      { value: 'user', label: 'Member' },
                      { value: 'admin', label: 'Admin' },
                    ]}
                  />
                </div>
                {teamMsg && <span className={`settings-msg tone-${teamMsg.tone}`}>{teamMsg.text}</span>}
                <button className="btn btn-primary" disabled={creating}>
                  {creating ? 'Adding…' : '+ Add teammate'}
                </button>
              </div>
            </form>

            <div className="team-list">
              {teamLoading && <div className="team-empty">Loading team…</div>}
              {!teamLoading && team.length === 0 && <div className="team-empty">No teammates yet.</div>}
              {!teamLoading && team.map((member) => {
                const isSelf = member.id === user?.id;
                return (
                  <div className="team-row" key={member.id}>
                    <span className="user-avatar">{member.name.charAt(0).toUpperCase()}</span>
                    <div className="team-row-id">
                      <strong>{member.name}{isSelf && <em className="team-you">you</em>}</strong>
                      <span>@{member.username} · {member.email}</span>
                    </div>
                    <div className="team-row-role">
                      <Select
                        value={member.role}
                        onChange={(v) => changeRole(member, v as 'admin' | 'user')}
                        options={[
                          { value: 'user', label: 'Member' },
                          { value: 'admin', label: 'Admin' },
                        ]}
                      />
                    </div>
                    <button
                      className="btn btn-reject btn-sm"
                      onClick={() => removeUser(member)}
                      disabled={isSelf}
                      title={isSelf ? "You can't remove yourself" : 'Remove teammate'}
                    >
                      Remove
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
