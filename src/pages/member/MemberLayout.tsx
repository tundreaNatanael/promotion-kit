// The member area (/app): a header with the two tabs, Posts and Accounts.

import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api, type Member } from '../../api';
import { BRAND_NAME, BrandMark } from '../../components/Brand';

export interface MemberContext {
  member: Member;
  /** Offline mode: the networks are stand-ins and nothing is posted for real. */
  sampleNetworks: boolean;
}

export function MemberLayout() {
  const [state, setState] = useState<MemberContext | null | undefined>(undefined);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    api<{ member: Member | null; sample_networks: boolean }>('/member/me')
      .then(({ member, sample_networks }) => {
        if (!member) {
          navigate(`/signin?next=${encodeURIComponent(location.pathname + location.search)}`, { replace: true });
          setState(null);
        } else setState({ member, sampleNetworks: sample_networks });
      })
      .catch(() => setState(null));
    // Only on first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (state === undefined) return <p className="page-message">Loading…</p>;
  if (state === null) return null;

  return (
    <div className="member">
      <header className="member-bar">
        <div className="member-bar-inner">
          <NavLink to="/app" end className="member-brand">
            <BrandMark size={28} />
            <span>{BRAND_NAME}</span>
          </NavLink>
          <nav className="member-tabs" aria-label="Member area">
            <NavLink to="/app" end>
              Posts
            </NavLink>
            <NavLink to="/app/accounts">Accounts</NavLink>
          </nav>
          <button
            type="button"
            className="btn btn-quiet btn-small"
            onClick={async () => {
              await api('/member/logout', { method: 'POST', body: {} });
              navigate('/signin', { replace: true });
            }}
          >
            Sign out
          </button>
        </div>
      </header>
      <main className="member-main">
        <Outlet context={state} />
      </main>
    </div>
  );
}
