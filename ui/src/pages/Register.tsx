import React, { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { LogoLockup } from '../components/BrandLogo.jsx';

const PLANS = [
  { id: 'starter', label: 'Starter', price: '$49/mo' },
  { id: 'growth',  label: 'Growth',  price: '$149/mo' },
  { id: 'scale',   label: 'Scale',   price: 'Custom' },
];

export function Register() {
  const { user, register } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const preselectedPlan = params.get('plan') || 'growth';

  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [company, setCompany] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [plan, setPlan] = useState(preselectedPlan);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (user) return <Navigate to="/app" replace />;

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    if (!/^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/i.test(username)) {
      setError('Username must be 1–64 chars; letters/digits/-/_ only.');
      return;
    }
    setSubmitting(true);
    try {
      await register({ username, name, email, password, company, plan });
      navigate('/app', { replace: true });
    } catch (err) {
      setError(err.message || 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <Link to="/" className="auth-logo" aria-label="Renderdrift">
        <LogoLockup mark={36} />
      </Link>
      <div className="auth-card auth-card-wide">
        <h1>Create your account</h1>
        <p className="auth-subtitle">Free and open source. Your screenshots stay on your own server.</p>

        {error && <div className="form-error">{error}</div>}

        <form onSubmit={onSubmit}>
          <div className="form-row">
            <div className="field">
              <label>Full name</label>
              <input
                type="text"
                placeholder="Ada Lovelace"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                autoFocus
              />
            </div>
            <div className="field">
              <label>Company</label>
              <input
                type="text"
                placeholder="Acme Inc."
                value={company}
                onChange={(e) => setCompany(e.target.value)}
              />
            </div>
          </div>

          <div className="form-row">
            <div className="field">
              <label>Username</label>
              <input
                type="text"
                placeholder="ada"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoComplete="username"
              />
              <div className="field-hint">Used to log in. Letters, digits, dashes.</div>
            </div>
            <div className="field">
              <label>Work email</label>
              <input
                type="email"
                placeholder="you@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="form-row">
            <div className="field">
              <label>Password</label>
              <input
                type="password"
                placeholder="At least 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Confirm password</label>
              <input
                type="password"
                placeholder="Repeat your password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="field">
            <label>Pick a plan</label>
            <div className="plan-pills">
              {PLANS.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  className={`plan-pill ${plan === p.id ? 'plan-pill-active' : ''}`}
                  onClick={() => setPlan(p.id)}
                >
                  <span className="plan-pill-name">{p.label}</span>
                  <span className="plan-pill-price">{p.price}</span>
                </button>
              ))}
            </div>
            <p className="field-hint">
              Plans and billing are illustrative in this preview. You'll be able to update or cancel any time.
            </p>
          </div>

          <button
            type="submit"
            className={`btn btn-primary auth-submit ${submitting ? 'btn-loading' : ''}`}
            disabled={submitting}
          >
            {submitting ? 'Creating account…' : 'Create account & start trial'}
          </button>
        </form>

        <div className="auth-foot">
          Already have an account? <Link to="/login">Log in</Link>
        </div>
      </div>
    </div>
  );
}
