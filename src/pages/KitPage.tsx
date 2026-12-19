// Public kit page, /k/:code. No login. Items by section, with copy and download.
// One-tap sharing, caption rotation per visit and tap tracking come in Sprint 2.

import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  api,
  isSample,
  STATISTICS_ENABLED,
  type EmailBlurbBody,
  type PublicItem,
  type PublicKit,
  type PublicPost,
  type SocialPostBody,
  type StatCardBody,
  type StoryBody,
  type TalkingPointsBody,
} from '../api';
import { BRAND_NAME, BrandMark, SampleBanner } from '../components/Brand';
import { NetworkIcon } from '../components/builder/icons';
import { CopyButton } from '../components/CopyButton';
import { NETWORK_SPEC } from '../../worker/posts';

const SECTION_INTRO: Record<string, string> = {
  Arguments: 'Points to use when you talk about the campaign.',
  Statistics: 'Images with approved figures and their sources.',
  'Social posts': 'Ready-made posts. Pick the wording you like.',
  Stories: 'Tall images for Instagram, Facebook or WhatsApp stories.',
  Email: 'A short text for a newsletter or an email.',
};

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');

function Sources({ sources }: { sources: PublicItem['sources'] }) {
  if (!sources.length) return null;
  return (
    <p className="kit-sources">
      Source{sources.length > 1 ? 's' : ''}:{' '}
      {sources.map((s, i) => (
        <span key={i}>
          {i > 0 && '; '}
          {s.url ? (
            <a href={s.url} target="_blank" rel="noreferrer">
              {s.title}
            </a>
          ) : (
            s.title
          )}
        </span>
      ))}
    </p>
  );
}

function DownloadButton({ url, name, label = 'Download image' }: { url: string; name: string; label?: string }) {
  const ext = /\.(\w+)$/.exec(url)?.[1] ?? 'png';
  return (
    <a className="btn btn-primary" href={`${url}?download=1&name=${encodeURIComponent(name)}`} download={`${name}.${ext}`}>
      {label}
    </a>
  );
}

const POSTS_SECTION = 'Posts by network';

/** Brand ambassadors: sign up once, connect their accounts, and share every post in one click (/app). */
function AmbassadorCard({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <p className="ambassador-line">
        <strong>Brand ambassador?</strong> Skip the copying: <Link to="/join">join</Link> or <Link to="/signin?next=/app">sign in</Link> and share
        each post to all your accounts with one click.
      </p>
    );
  }
  return (
    <section className="ambassador-card" aria-labelledby="ambassadors">
      <div className="ambassador-head">
        <p className="eyebrow">For brand ambassadors</p>
        <h2 id="ambassadors">Share everything with one click</h2>
        <p>
          Connect your Facebook Page, Instagram, X and Threads once. Then every post in this kit goes to all of them with one click, each
          with the right text and picture for that network.
        </p>
        <ul className="ambassador-nets" aria-label="Networks">
          {(['facebook', 'instagram', 'x', 'threads'] as const).map((n) => (
            <li key={n}>
              <NetworkIcon network={n} size={22} />
              {NETWORK_SPEC[n].label}
            </li>
          ))}
        </ul>
      </div>
      <div className="kit-actions">
        <Link className="btn btn-primary" to="/join">
          Join as an ambassador
        </Link>
        <Link className="btn" to="/signin?next=/app">
          I already have an account
        </Link>
      </div>
    </section>
  );
}

/** A post from the post builder: its text and its image or video, for each network. */
function BuilderPost({ post, index }: { post: PublicPost; index: number }) {
  const [network, setNetwork] = useState(post.networks[0].network);
  const current = post.networks.find((n) => n.network === network) ?? post.networks[0];
  // The same post for every network needs no tabs, just the list of networks it suits.
  const first = post.networks[0];
  const same = post.networks.every((n) => n.text === first.text && n.visual?.url === first.visual?.url);
  const label = NETWORK_SPEC[current.network].label;
  const visual = current.visual;
  return (
    <article className="kit-card">
      {same ? (
        <ul className="kit-nets" aria-label="Networks this post is for">
          {post.networks.map((n) => (
            <li key={n.network} className="kit-net">
              <NetworkIcon network={n.network} size={18} />
              {NETWORK_SPEC[n.network].label}
            </li>
          ))}
        </ul>
      ) : (
        <div className="kit-nets" role="tablist" aria-label="Network">
          {post.networks.map((n) => (
            <button
              key={n.network}
              type="button"
              role="tab"
              aria-selected={n.network === current.network}
              className={`kit-net${n.network === current.network ? ' is-on' : ''}`}
              onClick={() => setNetwork(n.network)}
            >
              <NetworkIcon network={n.network} size={18} />
              {NETWORK_SPEC[n.network].label}
            </button>
          ))}
        </div>
      )}
      {visual &&
        (visual.type === 'video' ? (
          <video key={visual.url} className="kit-media" src={visual.url} controls playsInline preload="metadata" />
        ) : (
          <img className="kit-media" src={visual.url} alt="" loading="lazy" />
        ))}
      {current.text && <p className="prewrap">{current.text}</p>}
      <div className="kit-actions">
        {current.text && <CopyButton text={current.text} label={same ? 'Copy post' : `Copy for ${label}`} className="btn btn-primary" />}
        {visual && (
          <DownloadButton
            url={visual.url}
            name={`post-${index + 1}${same ? '' : `-${current.network}`}`}
            label={visual.type === 'video' ? 'Download video' : 'Download image'}
          />
        )}
      </div>
    </article>
  );
}

function TalkingPoints({ item }: { item: PublicItem }) {
  const points = (item.body as TalkingPointsBody).points;
  return (
    <article className="kit-card">
      <ol className="kit-points">
        {points.map((p, i) => (
          <li key={i}>
            <p>{p}</p>
            <CopyButton text={p} className="btn btn-small" />
          </li>
        ))}
      </ol>
      <div className="kit-actions">
        <CopyButton text={points.map((p) => `• ${p}`).join('\n')} label="Copy all three" className="btn btn-primary" />
      </div>
      <Sources sources={item.sources} />
    </article>
  );
}

function StatCard({ item, index }: { item: PublicItem; index: number }) {
  const b = item.body as StatCardBody;
  return (
    <article className="kit-card">
      {item.image_url && <img className="kit-image square" src={item.image_url} alt={b.headline} loading="lazy" />}
      <p className="prewrap">{b.caption}</p>
      <div className="kit-actions">
        {item.image_url && <DownloadButton url={item.image_url} name={`stat-card-${index + 1}`} />}
        <CopyButton text={b.caption} label="Copy caption" />
      </div>
      <Sources sources={item.sources} />
    </article>
  );
}

function SocialPost({ item }: { item: PublicItem }) {
  const b = item.body as SocialPostBody;
  const [index, setIndex] = useState(0);
  const variant = item.variants[index] ?? item.variants[0];
  const text = `${variant?.text ?? ''}${b.hashtags.length ? `\n\n${b.hashtags.join(' ')}` : ''}`;
  return (
    <article className="kit-card">
      <p className="prewrap">{variant?.text}</p>
      {b.hashtags.length > 0 && <p className="hashtags">{b.hashtags.join(' ')}</p>}
      <div className="kit-actions">
        <CopyButton text={text} label="Copy post" className="btn btn-primary" />
        {item.variants.length > 1 && (
          <button type="button" className="btn" onClick={() => setIndex((i) => (i + 1) % item.variants.length)}>
            Another wording ({index + 1}/{item.variants.length})
          </button>
        )}
      </div>
      <Sources sources={item.sources} />
    </article>
  );
}

function Story({ item, index }: { item: PublicItem; index: number }) {
  const b = item.body as StoryBody;
  const text = [b.hook, b.body].filter(Boolean).join('\n\n');
  return (
    <article className="kit-card kit-story">
      {item.image_url && <img className="kit-image tall" src={item.image_url} alt={b.hook} loading="lazy" />}
      <div className="stack-sm">
        <p className="strong">{b.hook}</p>
        <p>{b.body}</p>
        <div className="kit-actions">
          {item.image_url && <DownloadButton url={item.image_url} name={`story-${index + 1}`} />}
          <CopyButton text={text} label="Copy text" />
        </div>
        <Sources sources={item.sources} />
      </div>
    </article>
  );
}

function Email({ item }: { item: PublicItem }) {
  const b = item.body as EmailBlurbBody;
  return (
    <article className="kit-card">
      <p className="label">Subject</p>
      <p className="strong">{b.subject}</p>
      <p className="label">Email</p>
      <p className="prewrap">{b.body}</p>
      <div className="kit-actions">
        <CopyButton text={b.body} label="Copy email" className="btn btn-primary" />
        <CopyButton text={b.subject} label="Copy subject" />
      </div>
      <Sources sources={item.sources} />
    </article>
  );
}

function KitItem({ item, index }: { item: PublicItem; index: number }) {
  switch (item.format) {
    case 'talking_points':
      return <TalkingPoints item={item} />;
    case 'stat_card':
      return <StatCard item={item} index={index} />;
    case 'social_post':
      return <SocialPost item={item} />;
    case 'story':
      return <Story item={item} index={index} />;
    case 'email_blurb':
      return <Email item={item} />;
  }
}

export function KitPage() {
  const { code } = useParams();
  const [kit, setKit] = useState<PublicKit | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<PublicKit>(`/public/kits/${encodeURIComponent(code ?? '')}`)
      .then((k) => {
        setKit(k);
        document.title = `${k.campaign.name} · Supporter kit`;
      })
      .catch((e: Error) => setError(e.message));
  }, [code]);

  if (error)
    return (
      <div className="kit-page">
        <p className="page-message">{error}</p>
      </div>
    );
  if (!kit) return <p className="page-message">Loading…</p>;

  // Posts from the builder sit with the generated social posts, before stories and email.
  const before = kit.sections.filter((s) => s.section !== 'Stories' && s.section !== 'Email');
  const after = kit.sections.filter((s) => !before.includes(s));
  const section = (s: PublicKit['sections'][number]) => (
    <section key={s.section} id={slug(s.section)} className="kit-section-public">
      <h2>{s.section}</h2>
      <p className="muted">{SECTION_INTRO[s.section]}</p>
      <div className={s.section === 'Stories' || s.section === 'Statistics' ? 'kit-grid' : 'stack'}>
        {s.items.map((item, i) => (
          <KitItem key={item.id} item={item} index={i} />
        ))}
      </div>
    </section>
  );

  return (
    <div className="kit-page">
      <header className="kit-hero">
        <div className="kit-hero-inner">
          <div className="kit-brand">
            <BrandMark size={36} />
            <span>{BRAND_NAME}</span>
          </div>
          <p className="eyebrow">Supporter kit</p>
          <h1>{kit.campaign.name}</h1>
          <p className="kit-message">{kit.campaign.message}</p>
          <div className="kit-hero-actions">
            {kit.campaign.link && (
              <a className="btn btn-gold" href={kit.campaign.link} target="_blank" rel="noreferrer">
                Visit the campaign page
              </a>
            )}
            <Link className="btn btn-hero-outline" to="/join">
              Brand ambassador? Share in one click
            </Link>
          </div>
        </div>
      </header>

      <nav className="kit-nav" aria-label="Sections">
        {[...before.map((s) => s.section), ...(kit.posts.length ? [POSTS_SECTION] : []), ...after.map((s) => s.section)].map((name) => (
          <a key={name} href={`#${slug(name)}`}>
            {name}
          </a>
        ))}
      </nav>

      <main className="kit-main">
        {(isSample(kit.campaign.name) || isSample(kit.campaign.message)) && <SampleBanner />}
        <AmbassadorCard />
        {before.map(section)}
        {kit.posts.length > 0 && (
          <section id={slug(POSTS_SECTION)} className="kit-section-public">
            <h2>{POSTS_SECTION}</h2>
            <p className="muted">Posts made for each network. Copy the text, save the image or video, and post it as your own.</p>
            <AmbassadorCard compact />
            <div className="stack">
              {kit.posts.map((post, i) => (
                <BuilderPost key={post.id} post={post} index={i} />
              ))}
            </div>
          </section>
        )}
        {after.map(section)}
        <footer className="kit-footer">
          <p>Thank you for sharing.{STATISTICS_ENABLED ? ' Please use the figures exactly as given, with their sources.' : ''}</p>
        </footer>
      </main>
    </div>
  );
}
