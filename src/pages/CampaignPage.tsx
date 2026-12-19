import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, isSample, type Campaign, type Kit, type Stat } from '../api';
import { SampleBanner } from '../components/Brand';
import { CampaignForm } from '../components/CampaignForm';
import { KitPanel } from '../components/KitPanel';
import { StatsPanel } from '../components/StatsPanel';

interface CampaignDetail {
  campaign: Campaign;
  stats: Stat[];
  kit: Kit | null;
  link: string | null;
}

export function CampaignPage() {
  const id = Number(useParams().id);
  const [data, setData] = useState<CampaignDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<CampaignDetail>(`/campaigns/${id}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const { campaign, stats, kit } = data;
  const approved = stats.filter((s) => s.approved_at).length;

  return (
    <div className="stack-lg">
      <div className="stack-sm">
        <Link to="/admin" className="back">
          ← All campaigns
        </Link>
        <h1>{campaign.name}</h1>
        {isSample(campaign.name) && <SampleBanner />}
      </div>

      <section className="card">
        <h2>1. Campaign</h2>
        <CampaignForm
          key={campaign.id}
          initial={{
            name: campaign.name,
            message: campaign.message,
            landing_url: campaign.landing_url,
            starts_on: campaign.starts_on,
            ends_on: campaign.ends_on,
          }}
          submitLabel="Save campaign"
          onSubmit={async (input) => {
            await api(`/campaigns/${id}`, { method: 'PUT', body: input });
            await load();
          }}
        />
      </section>

      <section className="card">
        <h2>
          2. Approved statistics <span className="count">{approved}</span>
        </h2>
        <StatsPanel campaignId={id} stats={stats} onChange={() => void load()} />
      </section>

      <section className="card">
        <h2>3. Kit</h2>
        <KitPanel key={kit?.id ?? 'none'} campaignId={id} kitId={kit?.id ?? null} approvedStats={approved} onKitCreated={() => void load()} />
      </section>
    </div>
  );
}
