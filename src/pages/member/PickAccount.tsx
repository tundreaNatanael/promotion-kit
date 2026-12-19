// /app/accounts/pick/:id: after Facebook login, pick the Page (or Instagram account) to post as.

import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, type AccountsData, type PendingChoice } from '../../api';
import { NetworkIcon } from '../../components/builder/icons';

function Picture({ url, network }: { url: string | null; network: 'facebook' | 'instagram' }) {
  return url ? <img className="avatar" src={url} alt="" width={40} height={40} /> : <NetworkIcon network={network} size={40} />;
}

export function PickAccount() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [choice, setChoice] = useState<PendingChoice | null>(null);
  const [connected, setConnected] = useState<string[]>([]);
  const [picked, setPicked] = useState<string>('');
  const [also, setAlso] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api<PendingChoice>(`/member/pending/${id}`), api<AccountsData>('/member/accounts')])
      .then(([c, a]) => {
        setChoice(c);
        setPicked(c.options[0]?.id ?? '');
        const have = a.accounts.filter((x) => x.status === 'connected').map((x) => x.network);
        setConnected(have);
        // Offer the partner account ticked only when it isn't connected yet.
        setAlso(c.network === 'facebook' ? !have.includes('instagram') : false);
      })
      .catch((e: Error) => setError(e.message));
  }, [id]);

  const option = choice?.options.find((o) => o.id === picked);
  const partner =
    choice?.network === 'facebook'
      ? option?.instagram && { label: `Also connect @${option.instagram.username} on Instagram`, network: 'instagram' }
      : option && { label: `Also connect the Page “${option.page.name}” on Facebook`, network: 'facebook' };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ connected: string[] }>(`/member/pending/${id}`, { body: { option: picked, also: !!partner && also } });
      navigate(`/app/accounts?connected=${r.connected.join(',')}`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect.');
      setBusy(false);
    }
  }

  return (
    <div className="stack-lg narrow-page">
      <div className="stack-sm">
        <Link to="/app/accounts" className="back">
          ← Accounts
        </Link>
        <h1>{choice?.network === 'instagram' ? 'Which Instagram account?' : 'Which Facebook Page?'}</h1>
        <p className="muted">
          {choice?.network === 'instagram'
            ? 'These are the Instagram professional accounts linked to Pages you manage.'
            : 'Facebook lets apps post to Pages, not to personal profiles. Pick the Page to share to.'}
        </p>
      </div>
      {error && <p className="error">{error}</p>}
      {choice && (
        <form className="stack" onSubmit={submit}>
          <ul className="pick-list" role="radiogroup">
            {choice.options.map((o) => {
              const ig = choice.network === 'instagram';
              return (
                <li key={o.id}>
                  <label className={`card pick-option${o.id === picked ? ' is-on' : ''}`}>
                    <input type="radio" name="option" value={o.id} checked={o.id === picked} onChange={() => setPicked(o.id)} />
                    <Picture url={ig ? (o.instagram?.picture ?? null) : o.page.picture} network={choice.network} />
                    <span>
                      <span className="strong">{ig ? `@${o.instagram?.username}` : o.page.name}</span>
                      <span className="muted small block">
                        {ig ? `Linked to the Page ${o.page.name}` : o.instagram ? `Instagram: @${o.instagram.username}` : 'No Instagram account linked'}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {partner && (
            <label className="check">
              <input type="checkbox" checked={also} onChange={(e) => setAlso(e.target.checked)} />
              <span>
                {partner.label}
                {connected.includes(partner.network) && <span className="muted small block">This replaces the one connected now.</span>}
              </span>
            </label>
          )}
          <button className="btn btn-primary btn-block" disabled={busy || !picked}>
            {busy ? 'Connecting…' : 'Connect'}
          </button>
        </form>
      )}
    </div>
  );
}
