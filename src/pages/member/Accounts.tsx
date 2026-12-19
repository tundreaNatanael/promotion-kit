// /app/accounts: connect a Facebook Page, Instagram, X and Threads, once.

import { useEffect, useState } from 'react';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import { api, formatDate, SOCIAL_NETWORKS, SOCIAL_SPEC, type AccountsData, type SocialAccount, type SocialNetwork } from '../../api';
import { SampleBanner } from '../../components/Brand';
import { NetworkIcon } from '../../components/builder/icons';
import type { MemberContext } from './MemberLayout';

export function Avatar({ account, size = 40 }: { account: Pick<SocialAccount, 'avatar_url' | 'network' | 'name'>; size?: number }) {
  const [broken, setBroken] = useState(false);
  if (account.avatar_url && !broken) {
    return <img className="avatar" src={account.avatar_url} alt="" width={size} height={size} onError={() => setBroken(true)} />;
  }
  return <NetworkIcon network={account.network} size={size} />;
}

function AccountCard({ network, account, available, onChange }: { network: SocialNetwork; account?: SocialAccount; available: boolean; onChange: (a: SocialAccount[]) => void }) {
  const spec = SOCIAL_SPEC[network];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connect = `/api/social/connect/${network}`;

  async function disconnect() {
    if (!confirm(`Disconnect ${spec.label}? Posts will stop going there until you connect it again.`)) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ accounts: SocialAccount[] }>(`/member/accounts/${network}`, { method: 'DELETE' });
      onChange(r.accounts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not disconnect.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className={`card account-card${account ? ' is-connected' : ''}${account?.status === 'reauth_required' ? ' needs-reauth' : ''}`}>
      <div className="account-head">
        <NetworkIcon network={network} size={32} />
        <div>
          <h2>{spec.label}</h2>
          <p className="muted small">{spec.what}</p>
        </div>
      </div>
      {account ? (
        <>
          <div className="account-who">
            <Avatar account={account} />
            <div>
              <p className="strong">{account.name}</p>
              <p className="muted small">
                {account.handle && <>@{account.handle} · </>}Connected {formatDate(account.connected_at)}
              </p>
            </div>
            {account.profile_url && (
              <a className="small" href={account.profile_url} target="_blank" rel="noreferrer">
                Open
              </a>
            )}
          </div>
          {account.status === 'reauth_required' && (
            <p className="error small">
              {account.status_detail ?? `The ${spec.label} connection has stopped working.`} Connect it again to keep sharing.
            </p>
          )}
          <div className="actions">
            {account.status === 'reauth_required' ? (
              <a className="btn btn-primary btn-small" href={connect}>
                Reconnect {spec.label}
              </a>
            ) : (
              <a className="btn btn-small" href={connect}>
                {network === 'facebook' || network === 'instagram' ? 'Switch account' : 'Reconnect'}
              </a>
            )}
            <button type="button" className="btn btn-quiet btn-small" onClick={disconnect} disabled={busy}>
              Disconnect
            </button>
          </div>
        </>
      ) : available ? (
        <div className="actions">
          <a className="btn btn-primary" href={connect}>
            Connect {spec.label}
          </a>
          {(network === 'facebook' || network === 'instagram') && <span className="muted small">You'll sign in with Facebook.</span>}
        </div>
      ) : (
        <p className="muted small">Not available yet: the site hasn't been set up for {spec.label}.</p>
      )}
      {error && <p className="error">{error}</p>}
    </li>
  );
}

export function Accounts() {
  const { sampleNetworks } = useOutletContext<MemberContext>();
  const [data, setData] = useState<AccountsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const connected = params.get('connected');
  const failed = params.get('error');
  const welcome = params.has('welcome');

  useEffect(() => {
    api<AccountsData>('/member/accounts')
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, []);

  const byNetwork = new Map(data?.accounts.map((a) => [a.network, a]));
  const count = data?.accounts.filter((a) => a.status === 'connected').length ?? 0;

  return (
    <div className="stack-lg">
      <div className="stack-sm">
        <h1>{welcome ? 'Welcome! Connect your accounts' : 'Your accounts'}</h1>
        <p className="muted">Connect each account once. After that, one click on a post shares it to all of them.</p>
      </div>
      {sampleNetworks && <SampleBanner>Offline mode: connecting uses sample accounts, and nothing is posted to the real networks.</SampleBanner>}
      {connected && (
        <p className="notice" role="status">
          {connected
            .split(',')
            .map((n) => SOCIAL_SPEC[n as SocialNetwork]?.label ?? n)
            .join(' and ')}{' '}
          {connected.includes(',') ? 'are' : 'is'} connected.{' '}
          <button type="button" className="link-quiet" onClick={() => setParams({})}>
            Dismiss
          </button>
        </p>
      )}
      {failed && (
        <p className="error" role="alert">
          {failed}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {data && (
        <>
          <ul className="account-grid">
            {SOCIAL_NETWORKS.map((n) => (
              <AccountCard
                key={n}
                network={n}
                account={byNetwork.get(n)}
                available={data.available[n]}
                onChange={(accounts) => setData({ ...data, accounts })}
              />
            ))}
          </ul>
          {count > 0 && (
            <div className="card next-step">
              <p>
                <strong>
                  {count} account{count === 1 ? '' : 's'} connected.
                </strong>{' '}
                Now pick a post to share.
              </p>
              <Link to="/app" className="btn btn-primary">
                See the posts
              </Link>
            </div>
          )}
        </>
      )}
    </div>
  );
}
