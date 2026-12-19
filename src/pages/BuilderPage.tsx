// The post builder for one campaign. On the left, one sheet: the campaign, its
// posts (each one an editor, or a folded row), and a bar to leave. On the right, a
// panel with the selected post's preview on each network, and the kit's images.
//
// Text saves itself a moment after typing stops. A link pasted into a post is read
// by the server (title, description, picture) and becomes the post's link card.

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, apiUpload, isSample, type BuilderData } from '../api';
import { SampleBanner } from '../components/Brand';
import { Icon } from '../components/builder/icons';
import { KitLibrary } from '../components/builder/KitLibrary';
import { PostCard, scopeOf, type PostPatch, type Reorder, type Scope } from '../components/builder/PostCard';
import { PreviewPanel } from '../components/builder/PostPreview';
import { checkPost, MAX_POSTS, NETWORK_SPEC, postLinkUrl, removeUrl, type CampaignPost, type Network } from '../../worker/posts';
import '../builder.css';

const SAVE_DELAY_MS = 700;
/** How long typing must pause before a link typed by hand is read. A pasted link is read at once. */
const LINK_DELAY_MS = 1200;

interface SaveJob {
  timer?: ReturnType<typeof setTimeout>;
  dirty: boolean;
  failed: boolean;
  running: Promise<void> | null;
}

interface LinkJob {
  timer?: ReturnType<typeof setTimeout>;
  running: boolean;
  /** The last address tried, so a page that can't be read isn't asked for again and again. */
  tried: string | null;
}

type PostReply = { post: CampaignPost };

/** A post being dragged to a new place, and the post it is over. */
interface Drag {
  id: number;
  over: number | null;
  place: 'before' | 'after';
}

/** Wide enough for the side panel to sit beside the posts instead of over them. */
const SIDE_BY_SIDE = '(min-width: 1180px)';

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

const day = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export function BuilderPage() {
  const campaignId = Number(useParams().id);
  const [data, setData] = useState<BuilderData | null>(null);
  const [posts, setPosts] = useState<CampaignPost[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  const [panel, setPanel] = useState(() => ({ open: window.matchMedia(SIDE_BY_SIDE).matches, tab: 'previews' as 'previews' | 'library' }));
  const [scopes, setScopes] = useState<Record<number, Scope>>({});
  const [drag, setDrag] = useState<Drag | null>(null);
  const [libraryBusy, setLibraryBusy] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState({ pending: 0, error: null as string | null, touched: false });
  const [linkBusy, setLinkBusy] = useState<ReadonlySet<number>>(new Set());

  // The latest posts, for timers and requests that finish after a render.
  const postsRef = useRef<CampaignPost[]>([]);
  const commit = useCallback((change: (list: CampaignPost[]) => CampaignPost[]) => {
    postsRef.current = change(postsRef.current);
    setPosts(postsRef.current);
  }, []);
  const merge = useCallback(
    (id: number, fields: Partial<CampaignPost>) => commit((list) => list.map((p) => (p.id === id ? { ...p, ...fields } : p))),
    [commit],
  );

  useEffect(() => {
    api<BuilderData>(`/campaigns/${campaignId}/builder`)
      .then((d) => {
        setData(d);
        commit(() => d.posts);
        setActiveId(d.posts[0]?.id ?? null);
        // Open on the first post; the rest stay folded until asked for.
        setCollapsed(new Set(d.posts.slice(1).map((p) => p.id)));
        document.title = `Post builder · ${d.campaign.name}`;
      })
      .catch((e: Error) => setLoadError(e.message));
    return () => {
      document.title = 'Promotion Kit';
    };
  }, [campaignId, commit]);

  // --- Saving text -------------------------------------------------------------

  const saveJobs = useRef(new Map<number, SaveJob>());

  const reportSaving = useCallback((message?: string) => {
    const jobs = [...saveJobs.current.values()];
    const failed = jobs.some((j) => j.failed);
    setSaving((s) => ({
      pending: jobs.filter((j) => j.dirty || j.running).length,
      error: failed ? (message ?? s.error ?? 'Could not save.') : null,
      touched: true,
    }));
  }, []);

  const runSave = useCallback(
    (id: number): Promise<void> => {
      const job = saveJobs.current.get(id);
      if (!job) return Promise.resolve();
      if (job.running) return job.running; // it saves again when it ends, if there is more
      const post = postsRef.current.find((p) => p.id === id);
      if (!post || !job.dirty) return Promise.resolve();
      job.dirty = false;
      job.running = (async () => {
        let message: string | undefined;
        try {
          await api(`/posts/${id}`, {
            method: 'PUT',
            body: { networks: post.networks, per_network: post.per_network, caption: post.caption, captions: post.captions },
          });
          job.failed = false;
        } catch (e) {
          job.failed = true;
          message = (e as Error).message;
        }
        job.running = null;
        if (job.dirty) await runSave(id);
        else reportSaving(message);
      })();
      reportSaving();
      return job.running;
    },
    [reportSaving],
  );

  const queueSave = useCallback(
    (id: number) => {
      const job = saveJobs.current.get(id) ?? { dirty: false, failed: false, running: null };
      saveJobs.current.set(id, job);
      job.dirty = true;
      clearTimeout(job.timer);
      job.timer = setTimeout(() => void runSave(id), SAVE_DELAY_MS);
      reportSaving();
    },
    [runSave, reportSaving],
  );

  const flushSave = useCallback(
    (id: number): Promise<void> => {
      clearTimeout(saveJobs.current.get(id)?.timer);
      return runSave(id);
    },
    [runSave],
  );

  function retrySaves() {
    for (const [id, job] of saveJobs.current) {
      if (!job.failed) continue;
      job.dirty = true;
      void flushSave(id);
    }
  }

  // Leaving the builder saves whatever is still waiting.
  useEffect(() => {
    const jobs = saveJobs.current;
    return () => {
      for (const id of jobs.keys()) void flushSave(id);
    };
  }, [flushSave]);

  useEffect(() => {
    if (!saving.pending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saving.pending]);

  // --- The link in a post ---------------------------------------------------------

  const linkJobs = useRef(new Map<number, LinkJob>());

  const runLink = useCallback(
    async (id: number, force = false) => {
      const job = linkJobs.current.get(id) ?? { running: false, tried: null };
      linkJobs.current.set(id, job);
      if (job.running) return;
      const post = postsRef.current.find((p) => p.id === id);
      if (!post) return;
      const wanted = postLinkUrl(post);
      // `tried` only stops an address that failed from being asked for again; a text with no link
      // (wanted is null) must still clear the card, or removing the address leaves the card behind.
      if (!force && (wanted === (post.link?.url ?? null) || (wanted !== null && wanted === job.tried))) return;

      job.running = true;
      job.tried = wanted;
      setLinkBusy((s) => new Set(s).add(id));
      try {
        const reply = wanted
          ? await api<PostReply>(`/posts/${id}/link`, { body: { url: wanted } })
          : await api<PostReply>(`/posts/${id}/link`, { method: 'DELETE' });
        merge(id, { link: reply.post.link });
        job.tried = null;
      } catch (e) {
        // Keep `tried`, so the same address is not asked for again on every keystroke.
        if (wanted) setError(`The link could not be read: ${(e as Error).message}`);
      } finally {
        job.running = false;
        setLinkBusy((s) => {
          const next = new Set(s);
          next.delete(id);
          return next;
        });
      }
      // The text may have moved on while the page was being read.
      const latest = postsRef.current.find((p) => p.id === id);
      if (latest && postLinkUrl(latest) !== wanted) void runLink(id);
    },
    [merge],
  );

  const queueLink = useCallback(
    (id: number, now: boolean) => {
      const job = linkJobs.current.get(id) ?? { running: false, tried: null };
      linkJobs.current.set(id, job);
      clearTimeout(job.timer);
      job.timer = setTimeout(() => void runLink(id), now ? 0 : LINK_DELAY_MS);
    },
    [runLink],
  );

  useEffect(() => {
    const jobs = linkJobs.current;
    return () => {
      for (const job of jobs.values()) clearTimeout(job.timer);
    };
  }, []);

  // --- Changes --------------------------------------------------------------------

  function change(id: number, patch: PostPatch, pasted = false) {
    // Back in bulk, the server drops what was set per network; do the same here.
    merge(id, patch.per_network === false ? { ...patch, medias: {} } : patch);
    queueSave(id);
    const post = postsRef.current.find((p) => p.id === id);
    if (post && postLinkUrl(post) !== (post.link?.url ?? null)) queueLink(id, pasted);
  }

  /**
   * The X on a link card. A post's link is the first address in its text, so taking the link out
   * means taking that address out of the text (shared and per network) and clearing the card.
   * The rest of the text, and any uploaded image or video, stay.
   */
  function removeLink(id: number) {
    const post = postsRef.current.find((p) => p.id === id);
    if (!post) return;
    const url = postLinkUrl(post);
    if (!url) {
      // Only a card is left, with no address in the text: clear it.
      void runLink(id, true);
      return;
    }
    const captions: CampaignPost['captions'] = {};
    for (const [network, text] of Object.entries(post.captions) as [Network, string][]) captions[network] = removeUrl(text, url);
    change(id, { caption: removeUrl(post.caption, url), captions }, true);
  }

  async function act(run: () => Promise<void>) {
    setError(null);
    try {
      await run();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // Order changes are sent one after another, so the last one wins on the server too.
  const orderChain = useRef<Promise<unknown>>(Promise.resolve());
  function saveOrder() {
    const ids = postsRef.current.map((p) => p.id);
    orderChain.current = orderChain.current
      .catch(() => undefined)
      .then(() => api(`/campaigns/${campaignId}/posts/order`, { method: 'PUT', body: { ids } }))
      .catch((e: Error) => setError(e.message));
  }

  async function addPost() {
    setAdding(true);
    await act(async () => {
      const { post } = await api<PostReply>(`/campaigns/${campaignId}/posts`, { body: {} });
      commit((list) => [...list, post]);
      setActiveId(post.id);
    });
    setAdding(false);
  }

  const duplicate = (id: number) =>
    act(async () => {
      await flushSave(id);
      const { post } = await api<PostReply>(`/campaigns/${campaignId}/posts`, { body: { copy_of: id } });
      commit((list) => {
        const at = list.findIndex((p) => p.id === id);
        return [...list.slice(0, at + 1), post, ...list.slice(at + 1)];
      });
      setActiveId(post.id);
      saveOrder();
    });

  function move(id: number, by: -1 | 1) {
    const list = postsRef.current;
    const from = list.findIndex((p) => p.id === id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= list.length) return;
    commit((current) => {
      const next = [...current];
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
    saveOrder();
  }

  const remove = (id: number) =>
    act(async () => {
      if (!confirm('Remove this post? Its text, image or video are deleted.')) return;
      const job = saveJobs.current.get(id);
      clearTimeout(job?.timer);
      clearTimeout(linkJobs.current.get(id)?.timer);
      await job?.running;
      saveJobs.current.delete(id);
      linkJobs.current.delete(id);
      reportSaving();
      await api(`/posts/${id}`, { method: 'DELETE' });
      const at = postsRef.current.findIndex((p) => p.id === id);
      commit((list) => list.filter((p) => p.id !== id));
      if (activeId === id) setActiveId((postsRef.current[at] ?? postsRef.current[at - 1])?.id ?? null);
    });

  /** Drop a dragged post before or after another one. */
  function place(id: number, targetId: number, where: 'before' | 'after') {
    const list = postsRef.current;
    const moved = list.find((p) => p.id === id);
    if (!moved || id === targetId) return;
    const rest = list.filter((p) => p.id !== id);
    const at = rest.findIndex((p) => p.id === targetId);
    if (at < 0) return;
    const next = [...rest.slice(0, where === 'before' ? at : at + 1), moved, ...rest.slice(where === 'before' ? at : at + 1)];
    if (next.every((p, i) => p.id === list[i].id)) return;
    commit(() => next);
    saveOrder();
  }

  const reorderFor = (id: number): Reorder => ({
    dragging: drag?.id === id,
    hint: drag && drag.over === id && drag.id !== id ? drag.place : null,
    start: (e, card) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', '');
      if (card) e.dataTransfer.setDragImage(card, 24, 24);
      setDrag({ id, over: null, place: 'before' });
    },
    end: () => setDrag(null),
    over: (e: DragEvent) => {
      if (!drag) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const box = e.currentTarget.getBoundingClientRect();
      const where = e.clientY < box.top + box.height / 2 ? 'before' : 'after';
      if (drag.over !== id || drag.place !== where) setDrag({ ...drag, over: id, place: where });
    },
    drop: (e: DragEvent) => {
      if (!drag) return;
      e.preventDefault();
      place(drag.id, id, drag.place);
      setDrag(null);
    },
  });

  // An image or video belongs to the whole post, or (per network) to one network.
  // Text still waiting to be saved goes first, so the server knows the post's mode.
  const mediaPath = (id: number, network: Network | null, shared = false) =>
    `/posts/${id}/media${network ? `?network=${network}${shared ? '&shared=1' : ''}` : ''}`;
  async function setMedia(id: number, send: () => Promise<PostReply>) {
    await flushSave(id);
    const { post } = await send();
    merge(id, { media: post.media, medias: post.medias });
  }
  const upload = (id: number, file: File, network: Network | null) => setMedia(id, () => apiUpload<PostReply>(mediaPath(id, network), file));
  const pickKitImage = (id: number, itemId: number, network: Network | null) =>
    setMedia(id, () => api<PostReply>(mediaPath(id, network), { body: { from_item: itemId } }));
  const removeMedia = (id: number, network: Network | null, shared?: boolean) =>
    setMedia(id, () => api<PostReply>(mediaPath(id, network, shared), { method: 'DELETE' }));

  function toggle(id: number) {
    setCollapsed((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  // --- Render ---------------------------------------------------------------------

  const checks = useMemo(() => new Map(posts.map((p) => [p.id, checkPost(p)])), [posts]);

  if (loadError) return <p className="error bld-message-only">{loadError}</p>;
  if (!data) return <p className="muted bld-message-only">Loading…</p>;

  const { campaign, locked } = data;
  const campaignUrl = `/admin/campaigns/${campaignId}`;
  const active = posts.find((p) => p.id === activeId) ?? posts[0] ?? null;
  const activeNumber = active ? posts.indexOf(active) + 1 : 0;
  const activeScope = active ? scopeOf(active, scopes[active.id]) : 'all';
  const activeNetwork = activeScope === 'all' ? null : activeScope;
  const unfinished = posts.filter((p) => checks.get(p.id)?.issues.length).length;
  const dates = [campaign.starts_on, campaign.ends_on].flatMap((d) => (d ? [day(d)] : [])).join(' to ');

  const openPanel = (tab: 'previews' | 'library') => setPanel({ open: true, tab });

  async function addKitImage(itemId: number) {
    if (!active) return;
    setLibraryBusy(itemId);
    await act(() => pickKitImage(active.id, itemId, activeNetwork));
    setLibraryBusy(null);
    // Over the posts (a narrow screen), the panel would hide the result.
    if (!window.matchMedia(SIDE_BY_SIDE).matches) setPanel((p) => ({ ...p, open: false }));
  }

  return (
    <div className="bld">
      <div className="bld-main">
        <div className="bld-control">
          <div className="bld-heading">
            <h1>Post builder</h1>
            <p className={`save-state${saving.error ? ' is-error' : ''}`} role="status">
              {saving.error ? (
                <>
                  Not saved: {saving.error}{' '}
                  <button type="button" className="text-btn" onClick={retrySaves}>
                    Try again
                  </button>
                </>
              ) : saving.pending ? (
                <>
                  <span className="spinner spinner-small" aria-hidden="true" /> Saving…
                </>
              ) : saving.touched ? (
                <>
                  <Icon name="check" size={14} /> All changes saved
                </>
              ) : null}
            </p>
          </div>
          <button type="button" className="panel-toggle" onClick={() => setPanel((p) => ({ ...p, open: !p.open }))} aria-expanded={panel.open} aria-controls="bld-side">
            <span className={panel.open ? 'turn-right' : 'turn-left'}>
              <Icon name="chevron" size={18} />
            </span>
            {panel.open ? 'Hide previews' : 'Post previews'}
          </button>
        </div>

        <div className="bld-form">
          <div className="bld-settings">
            <div className="bld-settings-top">
              <Link to={campaignUrl} className="back">
                ← Campaign
              </Link>
              <span className={`pill ${locked ? 'pill-live' : 'pill-draft'}`}>{locked ? 'Kit live' : 'Draft'}</span>
            </div>
            <h2 className="bld-name">{campaign.name}</h2>
            {campaign.message && <p className="bld-message">{campaign.message}</p>}
            <div className="bld-facts">
              {data.link ? (
                <a className="fact" href={data.link} target="_blank" rel="noreferrer" title="The campaign link, with its tracking tags">
                  <Icon name="link" size={16} /> {hostOf(data.link)}
                </a>
              ) : (
                <span className="fact is-quiet">
                  <Icon name="link" size={16} /> No landing page yet
                </span>
              )}
              {dates && (
                <span className="fact">
                  <Icon name="calendar" size={16} /> {dates}
                </span>
              )}
            </div>
            {isSample(campaign.name) && <SampleBanner />}
            {locked && (
              <div className="sample-banner" role="note">
                <strong>The kit is live.</strong> Its posts can be read here but not changed. Unpublish the kit on the campaign page to edit them.
              </div>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </div>

          <section className="bld-posts" aria-label="Posts">
            <p className="bld-data">
              Total posts: <strong>{posts.length}</strong>
              <span className="dot" aria-hidden="true" />
              Ready: <strong>{posts.length - unfinished}</strong>
              {unfinished > 0 && (
                <>
                  <span className="dot" aria-hidden="true" />
                  To finish: <strong className="is-warn">{unfinished}</strong>
                </>
              )}
            </p>

            {posts.length === 0 && (
              <div className="bld-empty">
                <p className="strong">Start with the first post.</p>
                <p className="muted">
                  Write it once for every network or tailor it to each, add an image, a video or a link, and check the preview before it goes in the kit.
                </p>
              </div>
            )}

            <div className="bld-list">
              {posts.map((post, i) => (
                <PostCard
                  key={post.id}
                  post={post}
                  number={i + 1}
                  check={checks.get(post.id)!}
                  active={post.id === active?.id}
                  collapsed={collapsed.has(post.id)}
                  locked={locked}
                  campaignLink={data.link}
                  linkBusy={linkBusy.has(post.id)}
                  scope={scopeOf(post, scopes[post.id])}
                  reorder={reorderFor(post.id)}
                  onScope={(scope) => setScopes((all) => ({ ...all, [post.id]: scope }))}
                  onActivate={() => setActiveId(post.id)}
                  onToggle={() => toggle(post.id)}
                  onChange={(patch, pasted) => change(post.id, patch, pasted)}
                  onMove={(by) => move(post.id, by)}
                  onDuplicate={() => void duplicate(post.id)}
                  onDelete={() => void remove(post.id)}
                  onUpload={(file, network) => upload(post.id, file, network)}
                  onRemoveMedia={(network, shared) => removeMedia(post.id, network, shared)}
                  onRefreshLink={() => void runLink(post.id, true)}
                  onRemoveLink={() => removeLink(post.id)}
                  onOpenLibrary={() => {
                    setActiveId(post.id);
                    openPanel('library');
                  }}
                />
              ))}
            </div>

            {!locked && posts.length < MAX_POSTS && (
              <div className="bld-toolbar">
                <button type="button" className="text-btn is-strong" onClick={() => void addPost()} disabled={adding}>
                  <Icon name="plus" size={18} /> {adding ? 'Adding…' : 'New post'}
                </button>
              </div>
            )}
          </section>

          <footer className="bld-footer">
            <Link to={campaignUrl} className="btn">
              Close
            </Link>
            <div className="bld-footer-end">
              <p className={`bld-ready${unfinished ? ' is-warn' : ''}`}>
                {posts.length === 0 ? (
                  'No posts yet'
                ) : unfinished ? (
                  <>
                    <Icon name="warning" size={16} /> {unfinished} post{unfinished === 1 ? '' : 's'} to finish
                  </>
                ) : (
                  <>
                    <Icon name="check" size={16} /> {posts.length === 1 ? 'The post is ready' : `All ${posts.length} posts are ready`}
                  </>
                )}
              </p>
              <Link to={`${campaignUrl}#kit`} className="btn btn-primary">
                Continue to the kit
              </Link>
            </div>
          </footer>
        </div>
      </div>

      {panel.open && (
        <aside className="bld-side" id="bld-side" aria-label="Previews and kit images">
          <div className="side-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={panel.tab === 'library'} className={panel.tab === 'library' ? 'is-on' : ''} onClick={() => openPanel('library')}>
              Kit images
            </button>
            <span className="side-sep" aria-hidden="true" />
            <button type="button" role="tab" aria-selected={panel.tab === 'previews'} className={panel.tab === 'previews' ? 'is-on' : ''} onClick={() => openPanel('previews')}>
              Post previews
            </button>
            <button type="button" className="icon-btn side-close" onClick={() => setPanel((p) => ({ ...p, open: false }))} aria-label="Hide the panel" data-tip="Hide panel">
              <Icon name="close" size={16} />
            </button>
          </div>
          <div className="side-body">
            {panel.tab === 'previews' ? (
              <PreviewPanel post={active} check={active ? (checks.get(active.id) ?? null) : null} number={activeNumber} linkBusy={active ? linkBusy.has(active.id) : false} />
            ) : (
              <KitLibrary
                images={data.kit_images}
                target={active ? `post ${activeNumber}${activeNetwork ? ` on ${NETWORK_SPEC[activeNetwork].label}` : ''}` : null}
                locked={locked}
                busy={libraryBusy}
                onUse={(itemId) => void addKitImage(itemId)}
              />
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
