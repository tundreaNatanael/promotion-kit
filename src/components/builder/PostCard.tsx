// One post in the builder. Folded, it is a single row. Open, it is an editor: a
// header (bulk or per network), the text, the image or video and the link's card,
// and a toolbar underneath.
//
// Edited in bulk, a post has one text and one image or video for every network.
// Customised per network, each network can have its own of both; "All" holds what
// the networks share until they are given their own.

import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import {
  captionFor,
  hasOwnMedia,
  MAX_MEDIA_BYTES,
  MEDIA_ACCEPT,
  mediaFor,
  mediaKind,
  NETWORK_SPEC,
  NETWORKS,
  orderNetworks,
  POST_TEXT_MAX,
  type CampaignPost,
  type Network,
  type PostCheck,
  type PostContent,
  type PostMedia,
} from '../../../worker/posts';
import { Icon, NetworkIcon } from './icons';

export type PostPatch = Partial<Pick<PostContent, 'networks' | 'per_network' | 'caption' | 'captions'>>;

/** What an open post is editing: what every network shares, or one network's own. */
export type Scope = Network | 'all';

/** The scope a post really shows: a network it is no longer offered for falls back to the first one. */
export function scopeOf(post: Pick<PostContent, 'per_network' | 'networks'>, wanted: Scope | undefined): Scope {
  if (!post.per_network || wanted === 'all') return 'all';
  if (wanted && post.networks.includes(wanted)) return wanted;
  return post.networks[0] ?? 'all';
}

/** Dragging a post by its handle to another place in the list. */
export interface Reorder {
  /** True while this post is the one being dragged. */
  dragging: boolean;
  /** Where the dragged post would land, when the pointer is over this one. */
  hint: 'before' | 'after' | null;
  start: (e: DragEvent, card: HTMLElement | null) => void;
  end: () => void;
  over: (e: DragEvent) => void;
  drop: (e: DragEvent) => void;
}

interface Props {
  post: CampaignPost;
  /** The post's number in the list, from 1. */
  number: number;
  check: PostCheck;
  active: boolean;
  collapsed: boolean;
  locked: boolean;
  /** The campaign link with UTM tags, or null when the campaign has none. */
  campaignLink: string | null;
  linkBusy: boolean;
  scope: Scope;
  reorder: Reorder;
  onScope: (scope: Scope) => void;
  onActivate: () => void;
  onToggle: () => void;
  /** `pasted` is true when the change came from a paste, so a pasted link is read at once. */
  onChange: (patch: PostPatch, pasted?: boolean) => void;
  onMove: (by: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** `network` null: the image or video every network shares. */
  onUpload: (file: File, network: Network | null) => Promise<void>;
  /** `shared` true: the network goes back to the shared image or video. */
  onRemoveMedia: (network: Network | null, shared?: boolean) => Promise<void>;
  onRefreshLink: () => void;
  /** The X on the link card: the link and its card go, the text stays. */
  onRemoveLink: () => void;
  onOpenLibrary: () => void;
}

const megabytes = (bytes: number) => Math.round(bytes / (1024 * 1024));
const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files');

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function Thumb({ media, className }: { media: PostMedia; className?: string }) {
  return media.type === 'video' ? (
    <video className={className} src={media.url} muted playsInline preload="metadata" />
  ) : (
    <img className={className} src={media.url} alt="" />
  );
}

/** The handle a post is dragged by. With the keyboard, the arrow keys move the post. */
function DragHandle({ number, reorder, onMove, card }: { number: number; reorder: Reorder; onMove: Props['onMove']; card: () => HTMLElement | null }) {
  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    onMove(e.key === 'ArrowUp' ? -1 : 1);
  }
  return (
    <span
      className="drag-handle"
      role="button"
      tabIndex={0}
      draggable
      aria-label={`Move post ${number}. Drag it, or use the up and down arrow keys.`}
      data-tip="Drag to reorder"
      onKeyDown={onKeyDown}
      onDragStart={(e) => reorder.start(e, card())}
      onDragEnd={reorder.end}
    >
      <Icon name="grip" size={16} />
    </span>
  );
}

/** Which networks the post is offered for. */
function NetworksButton({ post, locked, onChange }: { post: CampaignPost; locked: boolean; onChange: Props['onChange'] }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const all = post.networks.length === NETWORKS.length;

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const set = (networks: readonly Network[]) => onChange({ networks: orderNetworks(networks) });
  const label = all ? 'All networks' : `${post.networks.length} network${post.networks.length === 1 ? '' : 's'}`;

  return (
    <div className="nets" ref={wrap}>
      <button
        type="button"
        className={`tool-text${all ? '' : ' is-on'}`}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={`Networks: ${post.networks.map((n) => NETWORK_SPEC[n].label).join(', ') || 'none'}`}
      >
        <Icon name="share" size={18} />
        {label}
      </button>
      {open && (
        <div className="nets-menu" role="dialog" aria-label="Networks for this post">
          <Switch label={<strong>All networks</strong>} on={all} disabled={locked} onChange={(on) => set(on ? NETWORKS : [post.networks[0] ?? NETWORKS[0]])} />
          {NETWORKS.map((n) => {
            const on = post.networks.includes(n);
            return (
              <Switch
                key={n}
                label={
                  <>
                    <NetworkIcon network={n} size={18} />
                    {NETWORK_SPEC[n].label}
                  </>
                }
                on={on}
                // A post is always offered for at least one network.
                disabled={locked || (on && post.networks.length === 1)}
                onChange={(next) => set(next ? [...post.networks, n] : post.networks.filter((x) => x !== n))}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

function Switch({ label, on, disabled, onChange }: { label: ReactNode; on: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} className="switch" disabled={disabled} onClick={() => onChange(!on)}>
      <span className="switch-label">{label}</span>
      <span className="switch-track" aria-hidden="true" />
    </button>
  );
}

export function PostCard(props: Props) {
  const { post, number, check, active, collapsed, locked, campaignLink, linkBusy, scope, reorder, onChange } = props;
  const [mediaBusy, setMediaBusy] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pasted = useRef(false);

  // Per network: the network being edited, or null on "All". In bulk: always null.
  const network = scope === 'all' ? null : scope;
  const text = network ? captionFor(post, network) : post.caption;
  const ownText = network !== null && post.captions[network] !== undefined && post.captions[network] !== post.caption;
  const media = network ? mediaFor(post, network) : post.media;
  const ownMedia = network !== null && hasOwnMedia(post, network);
  const where = network ? NETWORK_SPEC[network].label : null;

  // The text box grows with its text.
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  });

  function setText(value: string, fromPaste = false) {
    onChange(network ? { captions: { ...post.captions, [network]: value } } : { caption: value }, fromPaste);
  }

  function insert(snippet: string) {
    const el = textRef.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const before = text.slice(0, start);
    const piece = `${before && !/\s$/.test(before) ? ' ' : ''}${snippet}`;
    setText(`${before}${piece}${text.slice(end)}`.slice(0, POST_TEXT_MAX), true);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + piece.length, start + piece.length);
    });
  }

  function toggleMode() {
    if (!post.per_network) {
      onChange({ per_network: true });
      props.onScope(post.networks[0] ?? 'all');
      return;
    }
    const customised =
      Object.keys(post.medias).length > 0 || post.networks.some((n) => post.captions[n] !== undefined && post.captions[n] !== post.caption);
    if (
      customised &&
      !confirm('Edit all posts in bulk again? The text and the images or videos you set per network are removed. What the networks share is kept.')
    ) {
      return;
    }
    onChange({ per_network: false, captions: {} });
    props.onScope('all');
  }

  function revertToSharedText() {
    if (!network) return;
    const captions = { ...post.captions };
    delete captions[network];
    onChange({ captions });
  }

  async function withMedia(run: () => Promise<void>) {
    setMediaBusy(true);
    setMediaError(null);
    try {
      await run();
    } catch (e) {
      setMediaError(e instanceof Error ? e.message : 'Could not update the image or video.');
    } finally {
      setMediaBusy(false);
    }
  }

  function chooseFile(file: File | undefined) {
    if (!file || locked) return;
    const kind = mediaKind(file.type);
    if (!kind) return setMediaError('Choose a PNG, JPEG, WebP or GIF image, or an MP4, MOV or WebM video.');
    if (file.size > MAX_MEDIA_BYTES[kind.type]) {
      return setMediaError(`That ${kind.type} is ${megabytes(file.size)} MB. The limit is ${megabytes(MAX_MEDIA_BYTES[kind.type])} MB.`);
    }
    void withMedia(() => props.onUpload(file, network));
  }

  const issues = check.issues.length;
  const classes = `post${active ? ' is-active' : ''}${issues ? ' has-issues' : ''}${reorder.dragging ? ' is-dragging' : ''}${reorder.hint ? ` drop-${reorder.hint}` : ''}`;
  const shell = {
    ref: cardRef,
    onFocusCapture: props.onActivate,
    onClick: props.onActivate,
    onDragOver: reorder.over,
    onDrop: reorder.drop,
    'aria-label': `Post ${number}`,
  };
  const handle = !locked && <DragHandle number={number} reorder={reorder} onMove={props.onMove} card={() => cardRef.current} />;

  if (collapsed) {
    const visual = post.media ?? Object.values(post.medias).find((m) => m) ?? (post.link?.image ? { url: post.link.image, type: 'image' as const } : null);
    const summary = (post.caption || Object.values(post.captions).find(Boolean) || '').trim();
    return (
      <article {...shell} className={`${classes} post-row`}>
        {handle}
        {visual && <Thumb media={visual} className="post-row-media" />}
        <div className="post-row-text">
          <p className="post-row-title">{post.link?.title ?? `Post ${number}`}</p>
          <p className={`post-row-comment${summary ? '' : ' muted'}`}>{summary || (visual ? 'No text' : 'Nothing written yet')}</p>
        </div>
        {issues > 0 && <span className="pill pill-flag">{issues} to finish</span>}
        <span className="post-row-nets" aria-label={post.networks.map((n) => NETWORK_SPEC[n].label).join(', ') || 'No network'}>
          {post.networks.map((n) => (
            <NetworkIcon key={n} network={n} size={16} />
          ))}
        </span>
        <button type="button" className="icon-btn" onClick={props.onToggle} aria-expanded={false} aria-label={`Open post ${number}`} data-tip="Open post">
          <Icon name="chevron" size={18} />
        </button>
      </article>
    );
  }

  // An uploaded image is the link card's picture: the card keeps the page's title and description.
  // A video can't be a card picture, so it still takes the card's place.
  const linkShown = Boolean(post.link || linkBusy) && media?.type !== 'video';
  const cardImage = linkShown && media?.type === 'image' ? media : null;

  return (
    <article {...shell} className={`${classes} post-open`}>
      <div
        className="ed"
        onDragOver={(e) => {
          if (!hasFiles(e) || locked) return;
          e.preventDefault();
          setDropping(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
        }}
        onDrop={(e) => {
          if (!hasFiles(e) || locked) return;
          e.preventDefault();
          setDropping(false);
          chooseFile(e.dataTransfer.files[0]);
        }}
      >
        {(dropping || mediaBusy) && (
          <div className="ed-drop" role="status">
            {mediaBusy ? 'Uploading…' : `Drop your image or video here${where ? ` for ${where}` : ''}`}
          </div>
        )}

        <header className="ed-head">
          <div className="ed-head-title">
            {handle}
            <strong>{post.per_network ? 'Individual network posts' : 'Bulk post'}</strong>
            <span className="ed-num">Post {number}</span>
          </div>
          <div className="ed-head-buttons">
            <button type="button" className="mode-btn" onClick={toggleMode} disabled={locked}>
              <Icon name={post.per_network ? 'layers' : 'split'} size={16} />
              {post.per_network ? 'Edit all posts in bulk' : 'Customise per network'}
            </button>
            <button type="button" className="icon-btn" onClick={props.onToggle} aria-expanded aria-label={`Fold post ${number}`} data-tip="Fold post">
              <span className="flip">
                <Icon name="chevron" size={18} />
              </span>
            </button>
          </div>
        </header>

        {post.per_network && (
          <div className="ed-top">
            <div className="seg" role="tablist" aria-label="What to edit">
              <button type="button" role="tab" aria-selected={scope === 'all'} className={scope === 'all' ? 'is-on' : ''} onClick={() => props.onScope('all')} data-tip="All networks">
                <Icon name="layers" size={18} />
                <span className="seg-label">All</span>
              </button>
              {post.networks.map((n) => {
                const own = hasOwnMedia(post, n) || (post.captions[n] !== undefined && post.captions[n] !== post.caption);
                return (
                  <button
                    key={n}
                    type="button"
                    role="tab"
                    aria-selected={n === scope}
                    aria-label={`${NETWORK_SPEC[n].label}${own ? ', customised' : ''}`}
                    className={n === scope ? 'is-on' : ''}
                    onClick={() => props.onScope(n)}
                    data-tip={`${NETWORK_SPEC[n].label}${own ? ' (customised)' : ''}`}
                  >
                    <NetworkIcon network={n} size={18} />
                    {own && <span className="seg-dot" />}
                  </button>
                );
              })}
            </div>
            <p className="ed-scope">
              {where ? (
                <>
                  Editing <strong>{where}</strong>
                  {!ownText && !ownMedia && ': same as the other networks until you change it'}
                </>
              ) : (
                'What every network gets, unless it has its own'
              )}
            </p>
          </div>
        )}

        <div className="ed-body">
          <div className="ed-comment">
            <textarea
              ref={textRef}
              rows={3}
              value={text}
              maxLength={POST_TEXT_MAX}
              disabled={locked}
              aria-label={where ? `Text for ${where}` : 'Text for every network'}
              placeholder={where ? `Write the ${where} caption, or paste a link to share` : 'Write a caption or paste a link to share'}
              onPaste={() => {
                pasted.current = true;
              }}
              onChange={(e) => {
                setText(e.target.value, pasted.current);
                pasted.current = false;
              }}
            />
            <div className="ed-under">
              {ownText && !locked ? (
                <button type="button" className="text-btn" onClick={revertToSharedText}>
                  Use the shared text
                </button>
              ) : (
                <span />
              )}
              <ul className="counts" aria-label="Characters used">
                {check.texts
                  .filter((t) => !network || t.network === network)
                  .map((t) => (
                    <li key={t.network} className={t.length > t.limit ? 'is-over' : ''} title={`${NETWORK_SPEC[t.network].label}: ${t.length} of ${t.limit} characters`}>
                      <NetworkIcon network={t.network} size={14} />
                      {t.length.toLocaleString('en')}
                      <span className="muted"> / {t.limit.toLocaleString('en')}</span>
                    </li>
                  ))}
              </ul>
            </div>
          </div>

          {media && !cardImage && (
            <div className="ed-media">
              <div className="ed-thumb">
                <Thumb media={media} />
                {where && !ownMedia && <span className="ed-thumb-tag">Shared</span>}
                {!locked && (
                  <button
                    type="button"
                    className="ed-remove"
                    onClick={() => void withMedia(() => props.onRemoveMedia(network))}
                    disabled={mediaBusy}
                    aria-label={where ? `Remove the ${media.type} on ${where}` : `Remove the ${media.type}`}
                    title="Remove"
                  >
                    <Icon name="close" size={14} />
                  </button>
                )}
              </div>
              <div className="ed-media-notes">
                {where && <p className="small">{ownMedia ? `Only ${where} gets this ${media.type}.` : `Upload another to give ${where} its own.`}</p>}
                {post.link && <p className="small muted">Networks show this {media.type} instead of the link's card.</p>}
                {ownMedia && !locked && (
                  <button type="button" className="text-btn" onClick={() => void withMedia(() => props.onRemoveMedia(network, true))} disabled={mediaBusy}>
                    Use the shared {post.media?.type ?? 'image'}
                  </button>
                )}
              </div>
            </div>
          )}

          {!media && ownMedia && (
            <p className="ed-none small">
              {where} posts without the shared {post.media?.type ?? 'image'}.{' '}
              {!locked && (
                <button type="button" className="text-btn" onClick={() => void withMedia(() => props.onRemoveMedia(network, true))} disabled={mediaBusy}>
                  Use the shared {post.media?.type ?? 'image'}
                </button>
              )}
            </p>
          )}

          {linkShown && (
            <div className="ed-meta">
              <div className="ed-meta-pic">
                {cardImage || post.link?.image ? (
                  <img className="ed-meta-img" src={cardImage?.url ?? post.link?.image ?? ''} alt="" />
                ) : (
                  <span className="ed-meta-img is-blank">
                    <Icon name="link" size={22} />
                  </span>
                )}
                {cardImage && !locked && (
                  <button
                    type="button"
                    className="ed-remove"
                    onClick={() => void withMedia(() => props.onRemoveMedia(network))}
                    disabled={mediaBusy}
                    aria-label={where ? `Remove the image on ${where}` : 'Remove the image'}
                    title="Remove your image"
                  >
                    <Icon name="close" size={14} />
                  </button>
                )}
              </div>
              <div className="ed-meta-info">
                {linkBusy || !post.link ? (
                  <p className="muted">Reading the linked page…</p>
                ) : (
                  <>
                    <a className="ed-meta-host" href={post.link.url} target="_blank" rel="noreferrer">
                      {post.link.site ?? hostOf(post.link.url)}
                    </a>
                    <p className="ed-meta-title">{post.link.title ?? 'No title found on this page'}</p>
                    {post.link.description && <p className="ed-meta-desc">{post.link.description}</p>}
                  </>
                )}
                {cardImage && <p className="small muted">Your image replaces the page's picture.</p>}
                {cardImage && where && <p className="small">{ownMedia ? `Only ${where} gets this image.` : `Upload another to give ${where} its own.`}</p>}
                {cardImage && ownMedia && !locked && (
                  <button type="button" className="text-btn" onClick={() => void withMedia(() => props.onRemoveMedia(network, true))} disabled={mediaBusy}>
                    Use the shared image
                  </button>
                )}
              </div>
              {!locked && (
                <div className="ed-meta-actions">
                  {!linkBusy && (
                    <button type="button" className="icon-btn" onClick={props.onRefreshLink} aria-label="Read the linked page again" data-tip="Read the page again">
                      <Icon name="refresh" size={16} />
                    </button>
                  )}
                  <button type="button" className="icon-btn" onClick={props.onRemoveLink} aria-label="Remove the link" data-tip="Remove the link">
                    <Icon name="close" size={16} />
                  </button>
                </div>
              )}
            </div>
          )}

          {mediaError && (
            <p className="error small" role="alert">
              {mediaError}
            </p>
          )}

          <div className="ed-tools">
            <div className="ed-tools-group">
              <button
                type="button"
                className="icon-btn"
                onClick={() => fileRef.current?.click()}
                disabled={locked || mediaBusy}
                aria-label={`${media ? 'Replace the' : 'Add an'} image or video${where ? ` for ${where}` : ''}`}
                data-tip={media ? 'Replace image or video' : 'Add image or video'}
              >
                <Icon name="image" size={20} />
              </button>
              <button type="button" className="icon-btn" onClick={props.onOpenLibrary} disabled={locked} aria-label="Use a kit image" data-tip="Use a kit image">
                <Icon name="images" size={20} />
              </button>
              <span className="tool-sep" aria-hidden="true" />
              <button
                type="button"
                className={`icon-btn${campaignLink && text.includes(campaignLink) ? ' is-on' : ''}`}
                onClick={() => campaignLink && insert(campaignLink)}
                disabled={locked || !campaignLink || text.includes(campaignLink)}
                aria-label="Add the campaign link"
                data-tip={
                  !campaignLink
                    ? 'No landing page yet'
                    : text.includes(campaignLink)
                      ? 'Campaign link is in the text'
                      : 'Add the campaign link'
                }
              >
                <Icon name="link" size={20} />
              </button>
              <NetworksButton post={post} locked={locked} onChange={onChange} />
              <button type="button" className="icon-btn" onClick={props.onDuplicate} disabled={locked} aria-label={`Duplicate post ${number}`} data-tip="Duplicate post">
                <Icon name="copy" size={20} />
              </button>
            </div>
            <button type="button" className="icon-btn is-danger" onClick={props.onDelete} disabled={locked} aria-label={`Remove post ${number}`} data-tip="Remove post">
              <Icon name="trash" size={20} />
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept={MEDIA_ACCEPT}
            hidden
            onChange={(e) => {
              chooseFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {issues > 0 && (
        <p className="ed-errors" role="status">
          {check.issues.map((issue) => issue.message).join(' ')}
        </p>
      )}
    </article>
  );
}
