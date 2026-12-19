import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom';
import { api, type Admin } from '../api';
import { BrandMark } from '../components/Brand';

export function AdminLayout() {
  const [admin, setAdmin] = useState<Admin | null | undefined>(undefined);
  const navigate = useNavigate();
  const location = useLocation();
  // The post builder is a workspace: it fills the window and scrolls inside its own panels.
  const workspace = useMatch('/admin/campaigns/:id/builder') !== null;

  useEffect(() => {
    api<{ admin: Admin | null }>('/auth/me')
      .then(({ admin }) => {
        if (!admin) navigate(`/login?next=${encodeURIComponent(location.pathname)}`, { replace: true });
        setAdmin(admin);
      })
      .catch(() => setAdmin(null));
    // Only on first load: later 401s are handled where they happen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (admin === undefined) return <p className="page-message">Loading…</p>;
  if (admin === null) return null;

  return (
    <div className={`admin${workspace ? ' is-workspace' : ''}`}>
      <header className="admin-bar">
        <Link to="/admin" className="admin-brand">
          <BrandMark size={28} />
          <span>Promotion Kit</span>
        </Link>
        <nav className="admin-nav" aria-label="Admin studio">
          <NavLink to="/admin" end className={({ isActive }) => (isActive || location.pathname.startsWith('/admin/campaigns') ? 'active' : '')}>
            Campaigns
          </NavLink>
          <NavLink to="/admin/people">People</NavLink>
        </nav>
        <div className="admin-user">
          <span className="muted">{admin.name ?? admin.email}</span>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={async () => {
              await api('/auth/logout', { method: 'POST', body: {} });
              navigate('/login', { replace: true });
            }}
          >
            Log out
          </button>
        </div>
      </header>
      <main className={`admin-main${workspace ? ' is-workspace' : ''}`}>
        <Outlet context={admin} />
      </main>
    </div>
  );
}
