// The kit for one campaign: generate, watch progress, edit items by section, approve.

import { useCallback, useEffect, useState } from 'react';
import { api, STATISTICS_ENABLED, type Item, type KitDetail, type KitView } from '../api';
import { CopyButton } from './CopyButton';
import { ItemCard } from './ItemCard';
import { KitStatusPill } from './KitStatusPill';

interface Props {
  campaignId: number;
  kitId: number | null;
  approvedStats: number;
  onKitCreated: (kitId: number) => void;
}

export function KitPanel({ campaignId, kitId, approvedStats, onKitCreated }: Props) {
  const [detail, setDetail] = useState<KitDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!kitId) return;
    try {
      setDetail(await api<KitDetail>(`/kits/${kitId}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [kitId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll while Claude is writing.
  const running = detail?.kit.generation_status === 'running';
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 2500);
    return () => clearInterval(t);
  }, [running, load]);

  async function generate() {
    if (detail?.total && !confirm('Generate the kit again? This replaces every item, including your edits.')) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ kit_id: number }>(`/campaigns/${campaignId}/generate`, { body: {} });
      if (r.kit_id !== kitId) onKitCreated(r.kit_id);
      else await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function kitAction(action: 'approve' | 'unpublish') {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      const view = await api<KitView>(`/kits/${detail.kit.id}/${action}`, { body: {} });
      setDetail({ ...detail, ...view });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const replaceItem = (item: Item) =>
    setDetail((d) => {
      if (!d) return d;
      const sections = d.sections.map((s) => ({ ...s, items: s.items.map((i) => (i.id === item.id ? item : i)) }));
      const all = sections.flatMap((s) => s.items);
      return { ...d, sections, flagged: all.filter((i) => i.flag).length };
    });

  const kit = detail?.kit;
  const live = kit?.status === 'live';
  const shareUrl = kit ? `${window.location.origin}/k/${kit.share_code}` : '';

  return (
    <div className="stack">
      <div className="kit-head">
        <div>
          <p className="muted small">Audience: general supporters · {STATISTICS_ENABLED ? 5 : 4} formats</p>
          {kit && <KitStatusPill status={kit.status} generation={kit.generation_status} />}
        </div>
        {!live && (
          <button type="button" className="btn btn-primary" onClick={generate} disabled={busy || running}>
            {detail?.total ? 'Generate again' : 'Generate kit'}
          </button>
        )}
      </div>

      {!kitId && (
        <p className="muted">
          {STATISTICS_ENABLED
            ? `Generating writes talking points, stat cards, a social post with five wordings, stories and an email blurb from the campaign message${
                approvedStats ? ` and its ${approvedStats} approved statistic${approvedStats === 1 ? '' : 's'}.` : '. Add approved statistics first if the kit should quote any.'
              }`
            : 'Generating writes talking points, a social post with five wordings, stories and an email blurb from the campaign message.'}
        </p>
      )}

      {error && <p className="error">{error}</p>}

      {running && (
        <div className="progress" role="status">
          <span className="spinner" aria-hidden="true" />
          <div>
            <strong>Claude is writing the kit.</strong>
            <p className="small muted">One request per format, then a check and the images. This usually takes a minute or two.</p>
          </div>
        </div>
      )}

      {kit?.generation_status === 'failed' && (
        <div className="flag" role="alert">
          <strong>Generation failed.</strong>
          {kit.generation_error && <p className="prewrap small">{kit.generation_error}</p>}
        </div>
      )}

      {kit?.generation_status === 'done' && kit.generation_error && (
        <div className="flag" role="alert">
          <strong>Some formats could not be generated.</strong>
          <p className="prewrap small">{kit.generation_error}</p>
        </div>
      )}

      {detail &&
        !running &&
        detail.sections
          .filter((s) => s.items.length)
          .map((s) => (
            <section key={s.section} className="kit-section">
              <h3>{s.section}</h3>
              <div className="stack">
                {s.items.map((item) => (
                  <ItemCard
                    key={`${item.id}-${item.edited_at ?? ''}-${item.image_url ?? ''}`}
                    item={item}
                    stats={detail.stats}
                    locked={live}
                    onSaved={replaceItem}
                    onDeleted={() => void load()}
                  />
                ))}
              </div>
            </section>
          ))}

      {detail && detail.total > 0 && !running && (
        <div className="approve-bar">
          {live ? (
            <>
              <div className="stack-sm">
                <strong>The kit is live.</strong>
                <a href={shareUrl} target="_blank" rel="noreferrer" className="share-url">
                  {shareUrl}
                </a>
                <p className="small muted">
                  Approved by {kit?.approved_by} on {kit?.approved_at?.slice(0, 10)}. Unpublish to edit it.
                </p>
              </div>
              <div className="actions">
                <CopyButton text={shareUrl} label="Copy link" className="btn btn-primary" />
                <button type="button" className="btn btn-quiet" onClick={() => void kitAction('unpublish')} disabled={busy}>
                  Unpublish
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="stack-sm">
                <strong>
                  {detail.flagged
                    ? `${detail.flagged} item${detail.flagged === 1 ? '' : 's'} to fix before approving`
                    : detail.posts.unfinished
                      ? `${detail.posts.unfinished} post${detail.posts.unfinished === 1 ? '' : 's'} to finish in the post builder before approving`
                      : 'Ready for approval'}
                </strong>
                <p className="small muted">
                  Approving publishes the kit page{detail.posts.total ? `, with the ${detail.posts.total} post${detail.posts.total === 1 ? '' : 's'} from the post builder` : ''}.
                  Nothing reaches supporters before this.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void kitAction('approve')}
                disabled={busy || detail.flagged > 0 || detail.posts.unfinished > 0}
              >
                Approve and publish
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
