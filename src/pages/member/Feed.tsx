// /app: the posts of every live campaign. Pick one, press "Share everywhere", and it goes
// to each connected network at once, with each network's own text and picture.

import { useEffect, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { api, SOCIAL_SPEC, timeAgo, type MemberPost, type Share, type ShareTarget, type SocialAccount, type SocialNetwork } from '../../api';
import { SampleBanner } from '../../components/Brand';
import { Icon, NetworkIcon } from '../../components/builder/icons';
import { CopyButton } from '../../components/CopyButton';
import { NETWORK_SPEC } from '../../../worker/posts';
import { isSocialNetwork } from '../../../worker/social/networks';
import { Avatar } from './Accounts';
import type { MemberContext } from './MemberLayout';

const POLL_MS = 1500;

function TargetLine({ target }: { target: ShareTarget }) {
  const label = SOCIAL_SPEC[target.network].label;
  return (
    <li className={`target-line is-${target.status}`}>
      <NetworkIcon network={target.network} size={22} />
      <div>
        <p>
          <span className="strong">{label}</span>
          {target.account_name && <span className="muted"> · {target.account_name}</span>}
        </p>
        {target.status === 'failed' && target.error && <p className="small target-error">{target.error}</p>}
      </div>
      <span className="target-state">
        {(target.status === 'pending' || target.status === 'posting') && (
          <>
            <span className="spinner" aria-hidden="true" /> Posting…
          </>
        )}
        {target.status === 'posted' &&
          (target.url ? (
            <a href={target.url} target="_blank" rel="noreferrer">
              <Icon name="check" size={16} /> View post
            </a>
          ) : (
            <>
              <Icon name="check" size={16} /> Posted
            </>
          ))}
        {target.status === 'failed' && (
          <>
            <Icon name="warning" size={16} /> Not posted
          </>
        )}
      </span>
    </li>
  );
}

const SHARE_HEADLINE: Record<Share['status'], string> = {
  running: 'Sharing…',
  done: 'Shared everywhere',
  partial: 'Shared, but not everywhere',
  failed: 'Not shared',
};

function ShareResult({ share, fresh }: { share: Share; fresh: boolean }) {
  const [open, setOpen] = useState(fresh || share.status !== 'done');
  useEffect(() => {
    if (fresh) setOpen(true);
  }, [fresh]);
  const posted = share.targets.filter((t) => t.status === 'posted').length;
  return (
    <section className={`share-result is-${share.status}`} aria-live="polite">
      <button type="button" className="share-result-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="strong">{fresh || share.status === 'running' ? SHARE_HEADLINE[share.status] : `You shared this ${timeAgo(share.created_at)}`}</span>
        <span className="muted small">
          {share.status === 'running' ? '' : `${posted} of ${share.targets.length} posted`}
          <Icon name={open ? 'up' : 'down'} size={16} />
        </span>
      </button>
      {open && (
        <ul className="target-lines">
          {share.targets.map((t) => (
            <TargetLine key={t.id} target={t} />
          ))}
        </ul>
      )}
    </section>
  );
}

function PostCard({ post, accounts }: { post: MemberPost; accounts: SocialAccount[] }) {
  const [view, setView] = useState(post.networks[0].network);
  const [share, setShare] = useState<Share | null>(post.last_share);
  const [fresh, setFresh] = useState(false);
  const [excluded, setExcluded] = useState<Set<SocialNetwork>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const running = share?.status === 'running';
  useEffect(() => {
    if (!share || share.status !== 'running') return;
    const t = setTimeout(async () => {
      try {
        const r = await api<{ share: Share }>(`/member/shares/${share.id}`);
        setShare(r.share);
      } catch {
        setShare({ ...share }); // try again on the next tick
      }
    }, POLL_MS);
    return () => clearTimeout(t);
  }, [share]);

  const current = post.networks.find((n) => n.network === view) ?? post.networks[0];
  const same = post.networks.every((n) => n.text === post.networks[0].text && n.visual?.url === post.networks[0].visual?.url);
  const social = post.networks.filter((n) => isSocialNetwork(n.network)).map((n) => n.network as SocialNetwork);
  const plan = new Map(post.plan.map((t) => [t.network, t]));
  const ready = post.plan.filter((t) => !t.problem && !excluded.has(t.network)).map((t) => t.network);
  const linkedin = post.networks.find((n) => n.network === 'linkedin');
  const account = (n: SocialNetwork) => accounts.find((a) => a.network === n);

  async function shareNow() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ share: Share }>(`/member/posts/${post.id}/share`, { body: { networks: ready } });
      setShare(r.share);
      setFresh(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not share.');
    } finally {
      setBusy(false);
    }
  }

  const everywhere = ready.length === social.length && ready.length > 1;
  const buttonLabel = running
    ? 'Sharing…'
    : everywhere
      ? 'Share everywhere'
      : ready.length
        ? `Share to ${ready.map((n) => SOCIAL_SPEC[n].label).join(', ').replace(/, ([^,]+)$/, ' and $1')}`
        : 'Share';

  return (
    <article className="card share-card">
      <p className="eyebrow">{post.campaign.name}</p>
      {!same && (
        <div className="kit-nets" role="tablist" aria-label="Preview for">
          {post.networks.map((n) => (
            <button
              key={n.network}
              type="button"
              role="tab"
              aria-selected={n.network === current.network}
              className={`kit-net${n.network === current.network ? ' is-on' : ''}`}
              onClick={() => setView(n.network)}
            >
              <NetworkIcon network={n.network} size={18} />
              {NETWORK_SPEC[n.network].label}
            </button>
          ))}
        </div>
      )}
      {current.visual &&
        (current.visual.type === 'video' ? (
          <video key={current.visual.url} className="kit-media" src={current.visual.url} controls playsInline preload="metadata" />
        ) : (
          <img className="kit-media" src={current.visual.url} alt="" loading="lazy" />
        ))}
      {current.text && <p className="prewrap share-text">{current.text}</p>}

      <div className="share-to">
        <p className="label">Goes to</p>
        <ul className="target-chips">
          {social.map((n) => {
            const t = plan.get(n);
            const label = SOCIAL_SPEC[n].label;
            if (!t) {
              return (
                <li key={n}>
                  <Link to="/app/accounts" className="target-chip is-off" title={`Connect ${label} to share there`}>
                    <NetworkIcon network={n} size={18} />
                    {label}
                    <span className="small">Connect</span>
                  </Link>
                </li>
              );
            }
            if (t.problem) {
              return (
                <li key={n}>
                  <span className="target-chip is-blocked" title={t.problem}>
                    <NetworkIcon network={n} size={18} />
                    {label}
                    <Icon name="warning" size={14} />
                  </span>
                </li>
              );
            }
            const a = account(n);
            return (
              <li key={n}>
                <label className={`target-chip${excluded.has(n) ? ' is-excluded' : ' is-on'}`}>
                  <input
                    type="checkbox"
                    checked={!excluded.has(n)}
                    disabled={running}
                    onChange={() => {
                      const next = new Set(excluded);
                      if (next.has(n)) next.delete(n);
                      else next.add(n);
                      setExcluded(next);
                    }}
                  />
                  {a ? <Avatar account={a} size={18} /> : <NetworkIcon network={n} size={18} />}
                  {label}
                </label>
              </li>
            );
          })}
        </ul>
        {post.plan
          .filter((t) => t.problem)
          .map((t) => (
            <p key={t.network} className="small warn">
              {SOCIAL_SPEC[t.network].label}: {t.problem}
            </p>
          ))}
      </div>

      {share && <ShareResult key={share.id} share={share} fresh={fresh} />}
      {error && <p className="error">{error}</p>}

      <div className="kit-actions">
        <button type="button" className="btn btn-primary btn-share" disabled={busy || running || !ready.length} onClick={shareNow}>
          {(busy || running) && <span className="spinner on-dark" aria-hidden="true" />}
          {share && !running && share.status !== 'failed' && ready.length ? `${buttonLabel} again` : buttonLabel}
        </button>
        {linkedin?.text && <CopyButton text={linkedin.text} label="Copy for LinkedIn" />}
      </div>
    </article>
  );
}

export function Feed() {
  const { member, sampleNetworks } = useOutletContext<MemberContext>();
  const [data, setData] = useState<{ posts: MemberPost[]; accounts: SocialAccount[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ posts: MemberPost[]; accounts: SocialAccount[] }>('/member/posts')
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, []);

  const connected = data?.accounts.filter((a) => a.status === 'connected') ?? [];
  const stale = data?.accounts.filter((a) => a.status === 'reauth_required') ?? [];
  const firstName = member.name.replace(/\[SAMPLE\]/g, '').trim().split(/\s+/)[0] || member.name;

  return (
    <div className="stack-lg">
      <div className="stack-sm">
        <h1>Hi {firstName}</h1>
        <p className="muted">Pick a post and share it to all your accounts with one click.</p>
      </div>
      {sampleNetworks && <SampleBanner>Demo mode: shares go to sample accounts and nothing is posted for real. A post with [FAIL] in its text shows what a refused post looks like.</SampleBanner>}
      {error && <p className="error">{error}</p>}
      {data && (
        <>
          {connected.length ? (
            <div className="connected-strip">
              <span className="label">Sharing to</span>
              <ul>
                {connected.map((a) => (
                  <li key={a.id} title={`${SOCIAL_SPEC[a.network].label}: ${a.name}`}>
                    <Avatar account={a} size={26} />
                    <span className="small">{a.handle ? `@${a.handle}` : a.name}</span>
                  </li>
                ))}
              </ul>
              <Link to="/app/accounts" className="small">
                Manage
              </Link>
            </div>
          ) : (
            <div className="card next-step">
              <p>
                <strong>Connect your accounts first.</strong> Then each post below goes to all of them with one click.
              </p>
              <Link to="/app/accounts" className="btn btn-primary">
                Connect accounts
              </Link>
            </div>
          )}
          {stale.length > 0 && (
            <p className="error">
              {stale.map((a) => SOCIAL_SPEC[a.network].label).join(' and ')} need{stale.length === 1 ? 's' : ''} reconnecting.{' '}
              <Link to="/app/accounts">Reconnect</Link>
            </p>
          )}
          {data.posts.length === 0 ? (
            <div className="card empty">
              <p>No posts to share yet.</p>
              <p className="muted">When the campaign team publishes posts, they appear here.</p>
            </div>
          ) : (
            <div className="share-feed">
              {data.posts.map((p) => (
                <PostCard key={p.id} post={p} accounts={data.accounts} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
