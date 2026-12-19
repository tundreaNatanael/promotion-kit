import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, isSample, type CampaignSummary } from '../api';
import { KitStatusPill } from '../components/KitStatusPill';

export function Campaigns() {
  const [campaigns, setCampaigns] = useState<CampaignSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ campaigns: CampaignSummary[] }>('/campaigns')
      .then((r) => setCampaigns(r.campaigns))
      .catch((e: Error) => setError(e.message));
  }, []);

  return (
    <div className="stack">
      <div className="page-head">
        <h1>Campaigns</h1>
        <Link to="/admin/campaigns/new" className="btn btn-primary">
          New campaign
        </Link>
      </div>
      {error && <p className="error">{error}</p>}
      {campaigns === null && !error && <p className="muted">Loading…</p>}
      {campaigns?.length === 0 && (
        <div className="card empty">
          <p>No campaigns yet.</p>
          <p className="muted">Create one with the hospice's campaign message, then add its approved statistics.</p>
        </div>
      )}
      <ul className="campaign-list">
        {campaigns?.map((c) => (
          <li key={c.id}>
            <Link to={`/admin/campaigns/${c.id}`} className="card campaign-row">
              <div>
                <h2>{c.name}</h2>
                <p className="muted small">
                  {c.approved_stats} approved statistic{c.approved_stats === 1 ? '' : 's'}
                  {c.starts_on ? ` · from ${c.starts_on}` : ''}
                  {c.ends_on ? ` to ${c.ends_on}` : ''}
                </p>
              </div>
              <div className="row-end">
                {isSample(c.name) && <span className="pill pill-sample">Sample</span>}
                <KitStatusPill status={c.kit_status} generation={c.generation_status} />
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
