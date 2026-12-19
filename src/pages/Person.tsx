// /admin/people/:id: one person. Their accounts and every share with its result,
// and the admin's notes, tags and access switch.

import { useEffect, useState, type KeyboardEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, formatDate, SOCIAL_SPEC, timeAgo, type PersonDetail, type Share } from '../api';
import { NetworkIcon } from '../components/builder/icons';
import { Avatar } from './member/Accounts';
import { initials } from './People';

const SHARE_STATUS: Record<Share['status'], { label: string; className: string }> = {
  running: { label: 'Sharing', className: 'pill-busy' },
  done: { label: 'Shared', className: 'pill-live' },
  partial: { label: 'Partly shared', className: 'pill-busy' },
  failed: { label: 'Failed', className: 'pill-flag' },
};

function ShareRow({ share }: { share: Share }) {
  const status = SHARE_STATUS[share.status];
  const first = share.targets[0];
  return (
    <li className="activity">
      <div className="activity-head">
        <span className={`pill ${status.className}`}>{status.label}</span>
        <span className="muted small" title={formatDate(share.created_at, true)}>
          {timeAgo(share.created_at)}
        </span>
        {share.campaign_name && <span className="small">{share.campaign_name}</span>}
      </div>
      {first?.text && <p className="activity-text small">{first.text}</p>}
      <ul className="activity-targets">
        {share.targets.map((t) => (
          <li key={t.id} className={`is-${t.status}`}>
            <NetworkIcon network={t.network} size={18} />
            <span className="small">
              {t.status === 'posted' ? (
                t.url ? (
                  <a href={t.url} target="_blank" rel="noreferrer">
                    Posted on {SOCIAL_SPEC[t.network].label}
                  </a>
                ) : (
                  `Posted on ${SOCIAL_SPEC[t.network].label}`
                )
              ) : t.status === 'failed' ? (
                <span className="target-error">
                  {SOCIAL_SPEC[t.network].label}: {t.error}
                </span>
              ) : (
                `${SOCIAL_SPEC[t.network].label}: posting…`
              )}
            </span>
          </li>
        ))}
      </ul>
    </li>
  );
}

export function Person() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<PersonDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [disabled, setDisabled] = useState(false);
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved'>('idle');

  useEffect(() => {
    api<PersonDetail>(`/people/${id}`)
      .then((d) => {
        setData(d);
        setNotes(d.person.notes);
        setTags(d.person.tags);
        setDisabled(!!d.person.disabled_at);
      })
      .catch((e: Error) => setError(e.message));
  }, [id]);

  const dirty = !!data && (notes !== data.person.notes || tags.join('\n') !== data.person.tags.join('\n') || disabled !== !!data.person.disabled_at);

  async function save() {
    setSaved('saving');
    setError(null);
    const pending = tagDraft.trim() ? [...tags, tagDraft.trim()] : tags;
    try {
      await api(`/people/${id}`, { method: 'PUT', body: { notes, tags: pending, disabled } });
      const d = await api<PersonDetail>(`/people/${id}`);
      setData(d);
      setTags(d.person.tags);
      setTagDraft('');
      setSaved('saved');
      setTimeout(() => setSaved('idle'), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
      setSaved('idle');
    }
  }

  function tagKey(e: KeyboardEvent<HTMLInputElement>) {
    if ((e.key === 'Enter' || e.key === ',') && tagDraft.trim()) {
      e.preventDefault();
      if (!tags.includes(tagDraft.trim())) setTags([...tags, tagDraft.trim()]);
      setTagDraft('');
    } else if (e.key === 'Backspace' && !tagDraft && tags.length) {
      setTags(tags.slice(0, -1));
    }
  }

  async function remove() {
    if (!data) return;
    if (!confirm(`Delete ${data.person.name}? Their account, connected accounts and share history are deleted for good. Posts already on the networks stay there.`)) return;
    try {
      await api(`/people/${id}`, { method: 'DELETE' });
      navigate('/admin/people', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete.');
    }
  }

  if (!data) return error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>;
  const p = data.person;

  return (
    <div className="stack-lg">
      <Link to="/admin/people" className="back">
        ← People
      </Link>
      <div className="person-head">
        <span className="initials big" aria-hidden="true">
          {initials(p.name)}
        </span>
        <div>
          <h1>{p.name}</h1>
          <p>
            <a href={`mailto:${p.email}`}>{p.email}</a>
          </p>
          {p.disabled_at && <span className="pill pill-flag">Access turned off {formatDate(p.disabled_at)}</span>}
        </div>
      </div>
      <dl className="facts">
        <div>
          <dt>Joined</dt>
          <dd>{formatDate(p.created_at)}</dd>
        </div>
        <div>
          <dt>Last seen</dt>
          <dd>{p.last_seen_at ? timeAgo(p.last_seen_at) : '—'}</dd>
        </div>
        <div>
          <dt>Shares</dt>
          <dd>{p.shares}</dd>
        </div>
        <div>
          <dt>Posts published</dt>
          <dd>{p.posts_published}</dd>
        </div>
        <div>
          <dt>Failed</dt>
          <dd className={p.posts_failed ? 'warn' : ''}>{p.posts_failed}</dd>
        </div>
      </dl>
      {error && <p className="error">{error}</p>}

      <div className="person-grid">
        <section className="stack">
          <h2>Activity</h2>
          {data.shares.length ? (
            <ul className="activity-list">
              {data.shares.map((s) => (
                <ShareRow key={s.id} share={s} />
              ))}
            </ul>
          ) : (
            <p className="card muted">Hasn't shared anything yet.</p>
          )}
        </section>

        <aside className="stack">
          <section className="card stack">
            <h2>Notes and tags</h2>
            <div className="field">
              <span>Tags</span>
              <div className="tag-editor">
                {tags.map((t) => (
                  <span key={t} className="pill">
                    {t}
                    <button type="button" aria-label={`Remove ${t}`} onClick={() => setTags(tags.filter((x) => x !== t))}>
                      ×
                    </button>
                  </span>
                ))}
                <input value={tagDraft} onChange={(e) => setTagDraft(e.target.value)} onKeyDown={tagKey} placeholder={tags.length ? '' : 'e.g. volunteer, board'} maxLength={40} />
              </div>
            </div>
            <label className="field">
              <span>Notes</span>
              <textarea rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Only admins see these." />
            </label>
            <label className="check">
              <input type="checkbox" checked={disabled} onChange={(e) => setDisabled(e.target.checked)} />
              <span>
                Turn off access
                <span className="muted small block">Signs them out and stops them signing in or sharing.</span>
              </span>
            </label>
            <button type="button" className={`btn btn-primary${saved === 'saved' ? ' is-done' : ''}`} onClick={save} disabled={saved === 'saving' || (!dirty && !tagDraft.trim())}>
              {saved === 'saving' ? 'Saving…' : saved === 'saved' ? 'Saved' : 'Save'}
            </button>
          </section>

          <section className="card stack">
            <h2>Connected accounts</h2>
            {data.accounts.length ? (
              <ul className="mini-accounts">
                {data.accounts.map((a) => (
                  <li key={a.id}>
                    <Avatar account={a} size={32} />
                    <div>
                      <p className="small">
                        <span className="strong">{SOCIAL_SPEC[a.network].label}</span> ·{' '}
                        {a.profile_url ? (
                          <a href={a.profile_url} target="_blank" rel="noreferrer">
                            {a.handle ? `@${a.handle}` : a.name}
                          </a>
                        ) : a.handle ? (
                          `@${a.handle}`
                        ) : (
                          a.name
                        )}
                      </p>
                      <p className={`small ${a.status === 'connected' ? 'muted' : 'warn'}`}>
                        {a.status === 'connected' ? `Connected ${formatDate(a.connected_at)}` : 'Needs to reconnect'}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">No accounts connected yet.</p>
            )}
          </section>

          <button type="button" className="link-btn" onClick={remove}>
            Delete this person
          </button>
        </aside>
      </div>
    </div>
  );
}
