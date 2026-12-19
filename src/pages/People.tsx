// /admin/people: everyone who signed up, like a CRM list. Search, filter, sort, export.

import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, formatDate, SOCIAL_NETWORKS, SOCIAL_SPEC, timeAgo, type PeopleData, type PersonSummary, type SocialNetwork } from '../api';
import { NetworkIcon } from '../components/builder/icons';
import { CopyButton } from '../components/CopyButton';

type Filter = 'all' | 'connected' | 'none' | 'reauth' | 'off' | SocialNetwork;
type Sort = 'newest' | 'active' | 'last_share' | 'name';

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'Everyone' },
  { value: 'connected', label: 'Connected an account' },
  { value: 'none', label: 'No account connected' },
  ...SOCIAL_NETWORKS.map((n) => ({ value: n as Filter, label: `Connected ${SOCIAL_SPEC[n].label}` })),
  { value: 'reauth', label: 'Needs to reconnect' },
  { value: 'off', label: 'Access turned off' },
];

function matches(p: PersonSummary, filter: Filter): boolean {
  const connected = p.accounts.filter((a) => a.status === 'connected');
  switch (filter) {
    case 'all':
      return true;
    case 'connected':
      return connected.length > 0;
    case 'none':
      return connected.length === 0;
    case 'reauth':
      return p.accounts.some((a) => a.status === 'reauth_required');
    case 'off':
      return !!p.disabled_at;
    default:
      return connected.some((a) => a.network === filter);
  }
}

const SORTS: Record<Sort, (a: PersonSummary, b: PersonSummary) => number> = {
  newest: (a, b) => b.created_at.localeCompare(a.created_at),
  active: (a, b) => b.posts_published - a.posts_published || b.shares - a.shares,
  last_share: (a, b) => (b.last_share_at ?? '').localeCompare(a.last_share_at ?? ''),
  name: (a, b) => a.name.localeCompare(b.name),
};

export function AccountIcons({ accounts }: { accounts: PersonSummary['accounts'] }) {
  if (!accounts.length) return <span className="muted small">None</span>;
  return (
    <span className="account-icons">
      {SOCIAL_NETWORKS.map((n) => {
        const a = accounts.find((x) => x.network === n);
        if (!a) return null;
        const stale = a.status !== 'connected';
        return (
          <span key={n} className={stale ? 'is-stale' : ''} title={`${SOCIAL_SPEC[n].label}: ${a.handle ? `@${a.handle}` : a.name}${stale ? ' (needs to reconnect)' : ''}`}>
            <NetworkIcon network={n} size={20} />
          </span>
        );
      })}
    </span>
  );
}

export function initials(name: string): string {
  return (
    name
      .replace(/\[SAMPLE\]/g, '')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('') || '?'
  );
}

export function People() {
  const [data, setData] = useState<PeopleData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('newest');
  const navigate = useNavigate();

  useEffect(() => {
    api<PeopleData>('/people')
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, []);

  const shown = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.people
      .filter((p) => matches(p, filter))
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q) || p.tags.some((t) => t.toLowerCase().includes(q)))
      .sort(SORTS[sort]);
  }, [data, query, filter, sort]);

  const joinLink = `${location.origin}/join`;
  const s = data?.summary;

  return (
    <div className="stack-lg">
      <div className="page-head">
        <h1>People</h1>
        <a className="btn btn-small" href="/api/people/export.csv">
          Export CSV
        </a>
      </div>
      {error && <p className="error">{error}</p>}
      {s && (
        <div className="tiles">
          <div className="tile">
            <span className="tile-value">{s.total.toLocaleString('en')}</span>
            <span className="tile-label">People</span>
            <span className="tile-sub">+{s.joined_30d} in 30 days</span>
          </div>
          <div className="tile">
            <span className="tile-value">{s.total ? Math.round((s.connected / s.total) * 100) : 0}%</span>
            <span className="tile-label">Connected an account</span>
            <span className="tile-sub">{s.connected === 1 ? '1 person' : `${s.connected.toLocaleString('en')} people`}</span>
          </div>
          <div className="tile">
            <span className="tile-value">{s.shares_30d.toLocaleString('en')}</span>
            <span className="tile-label">Shares</span>
            <span className="tile-sub">last 30 days</span>
          </div>
          <div className="tile">
            <span className="tile-value">{s.published_30d.toLocaleString('en')}</span>
            <span className="tile-label">Posts published</span>
            <span className="tile-sub">last 30 days</span>
          </div>
        </div>
      )}
      <div className="card share-join">
        <div>
          <p className="strong">Sign-up link</p>
          <p className="muted small">Send this to supporters. They join, connect their accounts, and share with one click.</p>
        </div>
        <code className="join-link">{joinLink}</code>
        <CopyButton text={joinLink} label="Copy link" className="btn btn-small" />
      </div>
      {data && data.people.length > 0 && (
        <div className="people-tools">
          <input type="search" placeholder="Search name, email or tag" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search people" />
          <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} aria-label="Show">
            {FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort by">
            <option value="newest">Newest first</option>
            <option value="active">Most posts published</option>
            <option value="last_share">Last shared</option>
            <option value="name">Name</option>
          </select>
        </div>
      )}
      {data?.people.length === 0 && (
        <div className="card empty">
          <p>No one has signed up yet.</p>
          <p className="muted">Share the sign-up link above. People appear here as soon as they join.</p>
        </div>
      )}
      {data && data.people.length > 0 && (
        <div className="card people-table-card">
          <p className="muted small people-count">
            {shown.length === data.people.length ? `${shown.length} ${shown.length === 1 ? 'person' : 'people'}` : `${shown.length} of ${data.people.length} people`}
          </p>
          <table className="people-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Accounts</th>
                <th className="num">Shares</th>
                <th className="num">Published</th>
                <th>Last share</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.id} onClick={() => navigate(`/admin/people/${p.id}`)} className={p.disabled_at ? 'is-off' : ''}>
                  <td>
                    <div className="person-cell">
                      <span className="initials" aria-hidden="true">
                        {initials(p.name)}
                      </span>
                      <div>
                        <Link to={`/admin/people/${p.id}`} onClick={(e) => e.stopPropagation()} className="strong">
                          {p.name}
                        </Link>
                        <span className="muted small block">{p.email}</span>
                        {(p.tags.length > 0 || p.disabled_at) && (
                          <span className="tag-row">
                            {p.disabled_at && <span className="pill pill-flag">Access off</span>}
                            {p.tags.map((t) => (
                              <span key={t} className="pill pill-quiet">
                                {t}
                              </span>
                            ))}
                          </span>
                        )}
                      </div>
                    </div>
                  </td>
                  <td data-label="Accounts">
                    <AccountIcons accounts={p.accounts} />
                  </td>
                  <td className="num" data-label="Shares">
                    {p.shares}
                  </td>
                  <td className="num" data-label="Published">
                    {p.posts_published}
                    {p.posts_failed > 0 && <span className="warn small"> ({p.posts_failed} failed)</span>}
                  </td>
                  <td data-label="Last share">{p.last_share_at ? timeAgo(p.last_share_at) : <span className="muted">Never</span>}</td>
                  <td data-label="Joined" title={formatDate(p.created_at, true)}>
                    {formatDate(p.created_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <p className="muted empty">No one matches.</p>}
        </div>
      )}
    </div>
  );
}
