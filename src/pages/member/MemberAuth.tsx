// Member sign-up (/join) and sign-in (/signin).

import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { BRAND_NAME, BrandMark } from '../../components/Brand';
import { NetworkIcon } from '../../components/builder/icons';

/** Only go back to a page of the member area. */
const safeNext = (next: string | null) => (next?.startsWith('/app') ? next : '/app');

function AuthShell({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <div className="login">
      <div className="login-card member-auth">
        <div className="login-head">
          <BrandMark size={40} />
          <div>
            <p className="eyebrow">{BRAND_NAME} supporters</p>
            <h1>{title}</h1>
          </div>
        </div>
        <p className="muted">{intro}</p>
        <ul className="auth-nets" aria-label="Networks you can share to">
          {(['facebook', 'instagram', 'x', 'threads'] as const).map((n) => (
            <li key={n}>
              <NetworkIcon network={n} size={22} />
            </li>
          ))}
        </ul>
        {children}
      </div>
    </div>
  );
}

export function Join() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/member/signup', { body: { name, email, password } });
      navigate('/app/accounts?welcome=1', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create your account.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Join and share" intro="Create an account, connect your social accounts once, then share each campaign post everywhere with one click.">
      <form className="card stack" onSubmit={submit}>
        <label className="field">
          <span>Your name</span>
          <input autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
        </label>
        <label className="field">
          <span>Email</span>
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={8}
            required
          />
          <small className="muted">At least 8 characters.</small>
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Creating your account…' : 'Create account'}
        </button>
        <p className="small muted center">
          Already joined? <Link to="/signin">Sign in</Link>
        </p>
      </form>
    </AuthShell>
  );
}

export function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const [params] = useSearchParams();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/member/login', { body: { email, password } });
      navigate(safeNext(params.get('next')), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Sign in" intro="Share the campaign's posts to your Facebook Page, Instagram, X and Threads in one click.">
      <form className="card stack" onSubmit={submit}>
        <label className="field">
          <span>Email</span>
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="small muted center">
          New here? <Link to="/join">Create an account</Link>
        </p>
      </form>
    </AuthShell>
  );
}
