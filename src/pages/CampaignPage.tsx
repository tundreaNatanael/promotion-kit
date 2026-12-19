import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api, isSample, STATISTICS_ENABLED, type Campaign, type Kit, type PostsSummary, type Stat } from '../api';
import { SampleBanner } from '../components/Brand';
import { CampaignForm } from '../components/CampaignForm';
import { CopyButton } from '../components/CopyButton';
import { KitPanel } from '../components/KitPanel';
import { StatsPanel } from '../components/StatsPanel';

interface CampaignDetail {
  campaign: Campaign;
  stats: Stat[];
  kit: Kit | null;
  posts: PostsSummary;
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

  // The post builder's "Continue to the kit" lands on the kit section.
  const kitRef = useRef<HTMLElement>(null);
  const toKit = useLocation().hash === '#kit';
  const loaded = data !== null;
  useEffect(() => {
    if (toKit && loaded) kitRef.current?.scrollIntoView({ block: 'start' });
  }, [toKit, loaded]);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const { campaign, stats, kit, posts } = data;
  const approved = stats.filter((s) => s.approved_at).length;
  const live = kit?.status === 'live';
  // Sections are numbered as shown, so the list has no gap while statistics are off.
  let step = 0;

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
        <h2>{++step}. Campaign</h2>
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

      {STATISTICS_ENABLED && (
        <section className="card">
          <h2>
            {++step}. Approved statistics <span className="count">{approved}</span>
          </h2>
          <StatsPanel campaignId={id} stats={stats} onChange={() => void load()} />
        </section>
      )}

      <section className="card">
        <h2>
          {++step}. Posts <span className="count">{posts.total}</span>
        </h2>
        <div className="posts-entry">
          <div className="stack-sm">
            <p>
              {posts.total === 0
                ? 'Write the posts supporters will share, for LinkedIn, Facebook, X, Instagram and Threads.'
                : posts.unfinished
                  ? `${posts.unfinished} of ${posts.total} post${posts.total === 1 ? '' : 's'} still need${posts.unfinished === 1 ? 's' : ''} work.`
                  : `${posts.total} post${posts.total === 1 ? ' is' : 's are'} ready.`}
            </p>
            <p className="small muted">
              One text for every network or a text per network, with an image, a video or a link, and a preview of each.
              {live ? ' The kit is live, so posts can be read but not changed.' : ' Posts are published with the kit.'}
            </p>
          </div>
          <Link to={`/admin/campaigns/${id}/builder`} className="btn btn-primary">
            {posts.total === 0 ? 'Build posts' : 'Open the post builder'}
          </Link>
        </div>
      </section>

      <section className="card" id="kit" ref={kitRef}>
        <h2>{++step}. Kit</h2>
        <KitPanel key={kit?.id ?? 'none'} campaignId={id} kitId={kit?.id ?? null} approvedStats={approved} onKitCreated={() => void load()} />
      </section>

      <section className="card stack">
        <h2>{++step}. Brand ambassadors</h2>
        <p className="small muted">
          Ambassadors join with this link, connect their Facebook Page, Instagram, X and Threads once, and share{' '}
          {live ? "this campaign's posts" : "this campaign's posts, once the kit is live,"} to all of them with one click. The kit page links here
          too.
        </p>
        <div className="share-join">
          <code className="join-link">{`${window.location.origin}/join`}</code>
          <CopyButton text={`${window.location.origin}/join`} label="Copy link" className="btn btn-small" />
          <Link to="/admin/people" className="btn btn-small btn-quiet">
            See who joined
          </Link>
        </div>
      </section>
    </div>
  );
}
