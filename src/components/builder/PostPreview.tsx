// How a post will look on each network it is offered for. These are sketches of
// each network's feed, close enough to judge length, line breaks, the picture and
// the link card; the networks change their layouts often.

import { useState, type ReactNode } from 'react';
import { findUrls, mediaFor, NETWORK_SPEC, type CampaignPost, type Network, type PostCheck, type PostLink, type PostMedia } from '../../../worker/posts';
import { Icon, NetworkIcon, type IconName } from './icons';

interface MockProps {
  text: string;
  /** The upload, or the linked page's picture when there is no upload. */
  visual: PostMedia | null;
  /** The link card, shown when the post has a link and no upload. */
  card: CardInfo | null;
}

interface CardInfo {
  host: string;
  title: string;
  description: string | null;
  image: string | null;
  loading: boolean;
}

// --- Text -----------------------------------------------------------------------

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** Networks show a link without its scheme, cut short. */
function shortUrl(url: string): string {
  const bare = url.replace(/^https?:\/\/(www\.)?/i, '');
  return bare.length > 34 ? `${bare.slice(0, 33)}…` : bare;
}

const TAG_OR_MENTION = /(?<![\p{L}\p{N}_])[#@][\p{L}\p{N}_]+/gu;

/** Colour links, hashtags and mentions the way a feed does. */
function rich(text: string): ReactNode[] {
  const marks = [
    ...findUrls(text).map((u) => ({ index: u.index, raw: u.url, shown: shortUrl(u.url) })),
    ...[...text.matchAll(TAG_OR_MENTION)].map((m) => ({ index: m.index ?? 0, raw: m[0], shown: m[0] })),
  ].sort((a, b) => a.index - b.index);

  const out: ReactNode[] = [];
  let at = 0;
  for (const mark of marks) {
    if (mark.index < at) continue; // a "#" inside a link belongs to the link
    if (mark.index > at) out.push(text.slice(at, mark.index));
    out.push(
      <span key={mark.index} className="pv-link">
        {mark.shown}
      </span>,
    );
    at = mark.index + mark.raw.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

interface Fold {
  chars: number;
  lines: number;
  more: string;
}

/** Where a feed cuts a long post, or -1 when it shows all of it. */
function foldAt(text: string, fold: Fold): number {
  let cut = -1;
  const breaks = [...text.matchAll(/\n/g)].map((m) => m.index ?? 0);
  if (breaks.length >= fold.lines) cut = breaks[fold.lines - 1];
  if (text.length > fold.chars && (cut < 0 || cut > fold.chars)) {
    const space = text.lastIndexOf(' ', fold.chars);
    cut = space > fold.chars * 0.6 ? space : fold.chars;
  }
  return cut;
}

function PostText({ text, fold, prefix }: { text: string; fold?: Fold; prefix?: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!text) return prefix ? null : <p className="pv-text is-empty">Your post text shows here.</p>;
  const cut = fold && !open ? foldAt(text, fold) : -1;
  return (
    <p className="pv-text">
      {prefix}
      {rich(cut >= 0 ? text.slice(0, cut).trimEnd() : text)}
      {cut >= 0 && fold && (
        <>
          …{' '}
          <button type="button" className="pv-more" onClick={() => setOpen(true)}>
            {fold.more}
          </button>
        </>
      )}
    </p>
  );
}

// --- Shared pieces ---------------------------------------------------------------

function Avatar({ size = 40 }: { size?: number }) {
  return (
    <svg className="pv-avatar" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="20" fill="#d9d3e3" />
      <circle cx="20" cy="15.5" r="6.5" fill="#fff" />
      <path d="M7.5 34.5c1.5-6.5 6.5-9.5 12.5-9.5s11 3 12.5 9.5A19.9 19.9 0 0 1 20 40a19.9 19.9 0 0 1-12.5-5.5z" fill="#fff" />
    </svg>
  );
}

function Media({ visual, className = '' }: { visual: PostMedia; className?: string }) {
  if (visual.type === 'video') {
    return <video className={`pv-media ${className}`} src={visual.url} controls muted playsInline preload="metadata" />;
  }
  return <img className={`pv-media ${className}`} src={visual.url} alt="" />;
}

/** The card a network builds from a link. `wide` puts the picture on top. */
function LinkCard({ card, wide }: { card: CardInfo; wide: boolean }) {
  return (
    <div className={`pv-card${wide && card.image ? ' is-wide' : ''}${card.loading ? ' is-loading' : ''}`}>
      {card.image ? (
        <img className="pv-card-img" src={card.image} alt="" />
      ) : (
        <span className="pv-card-img is-blank">
          <Icon name="link" size={22} />
        </span>
      )}
      <div className="pv-card-body">
        <p className="pv-card-host">{card.host}</p>
        <p className="pv-card-title">{card.loading ? 'Reading the page…' : card.title}</p>
        {card.description && wide && <p className="pv-card-desc">{card.description}</p>}
      </div>
    </div>
  );
}

function Attachment({ visual, card, wide = true, mediaClass }: MockProps & { wide?: boolean; mediaClass?: string }) {
  if (card) return <LinkCard card={card} wide={wide} />;
  if (visual) return <Media visual={visual} className={mediaClass} />;
  return null;
}

function Bar({ items, labels = true }: { items: [IconName, string][]; labels?: boolean }) {
  return (
    <div className={`pv-bar${labels ? '' : ' is-icons'}`}>
      {items.map(([icon, label]) => (
        <span key={icon} title={labels ? undefined : label}>
          <Icon name={icon} size={labels ? 18 : 19} />
          {labels && label}
        </span>
      ))}
    </div>
  );
}

// --- One sketch per network ------------------------------------------------------

function LinkedInMock(p: MockProps) {
  return (
    <div className="pv pv-linkedin">
      <div className="pv-author">
        <Avatar size={44} />
        <div>
          <p className="pv-name">
            Supporter name <span className="pv-dim">· 1st</span>
          </p>
          <p className="pv-dim">Friend of the hospice</p>
          <p className="pv-dim pv-meta">
            Now · <Icon name="globe" size={12} />
          </p>
        </div>
      </div>
      <PostText text={p.text} fold={{ chars: 210, lines: 3, more: 'more' }} />
      <Attachment {...p} />
      <Bar
        items={[
          ['thumb', 'Like'],
          ['comment', 'Comment'],
          ['repost', 'Repost'],
          ['send', 'Send'],
        ]}
      />
    </div>
  );
}

function FacebookMock(p: MockProps) {
  return (
    <div className="pv pv-facebook">
      <div className="pv-author">
        <Avatar />
        <div>
          <p className="pv-name">Supporter name</p>
          <p className="pv-dim pv-meta">
            Just now · <Icon name="globe" size={12} />
          </p>
        </div>
      </div>
      <PostText text={p.text} fold={{ chars: 480, lines: 7, more: 'See more' }} />
      <Attachment {...p} />
      <Bar
        items={[
          ['thumb', 'Like'],
          ['comment', 'Comment'],
          ['share', 'Share'],
        ]}
      />
    </div>
  );
}

function XMock(p: MockProps) {
  return (
    <div className="pv pv-x">
      <Avatar />
      <div className="pv-col">
        <p className="pv-byline">
          <span className="pv-name">Supporter name</span> <span className="pv-dim">@supporter · now</span>
        </p>
        <PostText text={p.text} />
        <Attachment {...p} mediaClass="is-rounded" />
        <Bar
          labels={false}
          items={[
            ['comment', 'Reply'],
            ['repost', 'Repost'],
            ['heart', 'Like'],
            ['chart', 'Views'],
            ['bookmark', 'Bookmark'],
          ]}
        />
      </div>
    </div>
  );
}

function InstagramMock({ text, visual }: MockProps) {
  const hasLink = findUrls(text).length > 0;
  return (
    <div className="pv pv-instagram">
      <div className="pv-author">
        <Avatar size={32} />
        <p className="pv-name">supporter_name</p>
        <span className="pv-dim pv-end">
          <Icon name="more" />
        </span>
      </div>
      {visual ? (
        <Media visual={visual} className="is-square" />
      ) : (
        <div className="pv-media is-square is-missing">
          <Icon name="image" size={28} />
          <p>Instagram posts need an image or a video.</p>
        </div>
      )}
      <div className="pv-bar is-icons">
        <span title="Like">
          <Icon name="heart" size={22} />
        </span>
        <span title="Comment">
          <Icon name="comment" size={22} />
        </span>
        <span title="Share">
          <Icon name="send" size={22} />
        </span>
        <span className="pv-end" title="Save">
          <Icon name="bookmark" size={22} />
        </span>
      </div>
      <PostText text={text} fold={{ chars: 125, lines: 2, more: 'more' }} prefix={<span className="pv-name">supporter_name </span>} />
      {hasLink && <p className="pv-hint">Links in an Instagram caption can't be tapped. Supporters may want it in their bio instead.</p>}
    </div>
  );
}

function ThreadsMock(p: MockProps) {
  return (
    <div className="pv pv-threads">
      <Avatar size={36} />
      <div className="pv-col">
        <p className="pv-byline">
          <span className="pv-name">supporter_name</span> <span className="pv-dim">now</span>
        </p>
        <PostText text={p.text} />
        <Attachment {...p} wide={false} mediaClass="is-rounded" />
        <Bar
          labels={false}
          items={[
            ['heart', 'Like'],
            ['comment', 'Reply'],
            ['repost', 'Repost'],
            ['send', 'Share'],
          ]}
        />
      </div>
    </div>
  );
}

const MOCKS: Record<Network, (p: MockProps) => ReactNode> = {
  linkedin: LinkedInMock,
  facebook: FacebookMock,
  x: XMock,
  instagram: InstagramMock,
  threads: ThreadsMock,
};

// --- The panel ------------------------------------------------------------------

/**
 * The link card for one network's text: networks build it from the first link. An uploaded image
 * is the card's picture and the card keeps the page's title and description; an uploaded video
 * can't be a card picture, so it replaces the card.
 */
function cardFor(text: string, media: PostMedia | null, link: PostLink | null, linkBusy: boolean): CardInfo | null {
  if (media?.type === 'video') return null;
  const first = findUrls(text)[0]?.url;
  if (!first) return null;
  const host = hostOf(first);
  const upload = media?.url ?? null;
  if (link?.url === first) {
    return { host, title: link.title ?? link.site ?? host, description: link.description, image: upload ?? link.image, loading: false };
  }
  return { host, title: host, description: null, image: upload, loading: linkBusy };
}

interface Props {
  post: CampaignPost | null;
  check: PostCheck | null;
  /** The post's number in the list, from 1. */
  number: number;
  /** True while the link's page is being read. */
  linkBusy: boolean;
}

export function PreviewPanel({ post, check, number, linkBusy }: Props) {
  if (!post || !check) return <p className="pv-empty">Add a post to see how it will look on each network.</p>;
  if (!check.texts.length) return <p className="pv-empty">Pick at least one network to see a preview.</p>;
  // Without an upload, only a network that can't post text alone falls back to the linked page's picture.
  const linkPicture: PostMedia | null = post.link?.image ? { url: post.link.image, type: 'image' } : null;

  return (
    <div className="pv-list">
      <p className="label">Preview · Post {number}</p>
      {check.texts.map((t) => {
        const Mock = MOCKS[t.network];
        // Each network shows its own image or video when it has one.
        const media = mediaFor(post, t.network);
        return (
          <section key={t.network} className="pv-item" aria-label={`${NETWORK_SPEC[t.network].label} preview`}>
            <header className="pv-item-head">
              <NetworkIcon network={t.network} size={18} />
              <strong>{NETWORK_SPEC[t.network].label}</strong>
              <span className={`pv-count${t.length > t.limit ? ' is-over' : ''}`}>
                {t.length.toLocaleString('en')} / {t.limit.toLocaleString('en')}
              </span>
            </header>
            <Mock
              text={t.text}
              visual={media ?? (NETWORK_SPEC[t.network].needsMedia ? linkPicture : null)}
              card={cardFor(t.text, media, post.link, linkBusy)}
            />
          </section>
        );
      })}
      <p className="small muted">
        Previews are approximate: each network changes its layout often, and builds the link card itself when a supporter posts.
      </p>
    </div>
  );
}
