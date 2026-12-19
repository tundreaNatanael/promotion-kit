// One generated item in the admin studio: read view, flag, and an editor per format.

import { useState, type FormEvent } from 'react';
import {
  api,
  FLAG_LABEL,
  FORMAT_LABEL,
  STATISTICS_ENABLED,
  type EmailBlurbBody,
  type Item,
  type SocialPostBody,
  type Stat,
  type StatCardBody,
  type StoryBody,
  type TalkingPointsBody,
} from '../api';

interface Props {
  item: Item;
  stats: Stat[];
  locked: boolean;
  onSaved: (item: Item) => void;
  onDeleted: () => void;
}

type Draft = Record<string, unknown>;

function draftFrom(item: Item): Draft {
  switch (item.format) {
    case 'social_post':
      return { variants: item.variants.map((v) => v.text), hashtags: (item.body as SocialPostBody).hashtags.join(' ') };
    default:
      return { ...(item.body as object) };
  }
}

function payloadFrom(item: Item, d: Draft): unknown {
  switch (item.format) {
    case 'social_post':
      return { variants: d.variants, hashtags: String(d.hashtags ?? '').split(/[\s,]+/).filter(Boolean) };
    case 'stat_card':
      return { headline: d.headline, caption: d.caption };
    default:
      return d;
  }
}

function Sources({ ids, stats }: { ids: number[]; stats: Stat[] }) {
  const used = stats.filter((s) => ids.includes(s.id));
  if (!used.length) return null;
  return (
    <p className="small muted sources">
      Quotes:{' '}
      {used.map((s, i) => (
        <span key={s.id}>
          {i > 0 && '; '}
          {s.value} ({s.source_title})
        </span>
      ))}
    </p>
  );
}

function ReadView({ item, stats }: { item: Item; stats: Stat[] }) {
  switch (item.format) {
    case 'talking_points':
      return (
        <ol className="points">
          {(item.body as TalkingPointsBody).points.map((p, i) => (
            <li key={i}>{p || <em className="muted">Empty</em>}</li>
          ))}
        </ol>
      );
    case 'social_post': {
      const b = item.body as SocialPostBody;
      return (
        <div className="stack-sm">
          {item.variants.map((v, i) => (
            <div key={v.id} className="variant">
              <span className="variant-label">Variant {i + 1}</span>
              <p className="prewrap">{v.text || <em className="muted">Empty</em>}</p>
            </div>
          ))}
          {b.hashtags.length > 0 && <p className="hashtags">{b.hashtags.join(' ')}</p>}
        </div>
      );
    }
    case 'stat_card': {
      const b = item.body as StatCardBody;
      const stat = stats.find((s) => s.id === b.stat_id);
      return (
        <div className="media-item">
          {item.image_url ? <img src={item.image_url} alt={b.headline} className="thumb square" /> : <div className="thumb square placeholder">No image yet</div>}
          <div className="stack-sm">
            <p className="label">Headline</p>
            <p>{b.headline || <em className="muted">Empty</em>}</p>
            <p className="label">Caption</p>
            <p className="prewrap">{b.caption || <em className="muted">Empty</em>}</p>
            {stat && <p className="small muted">Shows: {stat.claim}</p>}
          </div>
        </div>
      );
    }
    case 'story': {
      const b = item.body as StoryBody;
      return (
        <div className="media-item">
          {item.image_url ? <img src={item.image_url} alt={b.hook} className="thumb tall" /> : <div className="thumb tall placeholder">No image yet</div>}
          <div className="stack-sm">
            <p className="label">Hook</p>
            <p>{b.hook || <em className="muted">Empty</em>}</p>
            <p className="label">Body</p>
            <p>{b.body || <em className="muted">Empty</em>}</p>
            <p className="label">Button</p>
            <p>{b.call_to_action || <em className="muted">Empty</em>}</p>
          </div>
        </div>
      );
    }
    case 'email_blurb': {
      const b = item.body as EmailBlurbBody;
      return (
        <div className="stack-sm">
          <p className="label">Subject</p>
          <p>{b.subject || <em className="muted">Empty</em>}</p>
          <p className="label">Body</p>
          <p className="prewrap">{b.body || <em className="muted">Empty</em>}</p>
        </div>
      );
    }
  }
}

function Editor({ item, stats, draft, setDraft }: { item: Item; stats: Stat[]; draft: Draft; setDraft: (d: Draft) => void }) {
  const field = (key: string, label: string, rows = 0) => (
    <label className="field" key={key}>
      <span>{label}</span>
      {rows ? (
        <textarea rows={rows} value={String(draft[key] ?? '')} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
      ) : (
        <input value={String(draft[key] ?? '')} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
      )}
    </label>
  );

  switch (item.format) {
    case 'talking_points': {
      const points = draft.points as string[];
      return (
        <>
          {points.map((p, i) => (
            <label className="field" key={i}>
              <span>Point {i + 1}</span>
              <textarea
                rows={2}
                value={p}
                onChange={(e) => setDraft({ ...draft, points: points.map((x, j) => (j === i ? e.target.value : x)) })}
              />
            </label>
          ))}
        </>
      );
    }
    case 'social_post': {
      const variants = draft.variants as string[];
      return (
        <>
          {variants.map((v, i) => (
            <div className="field" key={i}>
              <span className="field-head">
                Variant {i + 1}
                {variants.length > 1 && (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => setDraft({ ...draft, variants: variants.filter((_, j) => j !== i) })}
                  >
                    Remove
                  </button>
                )}
              </span>
              <textarea
                rows={4}
                value={v}
                onChange={(e) => setDraft({ ...draft, variants: variants.map((x, j) => (j === i ? e.target.value : x)) })}
              />
            </div>
          ))}
          {variants.length < 10 && (
            <button type="button" className="btn btn-small" onClick={() => setDraft({ ...draft, variants: [...variants, ''] })}>
              Add a variant
            </button>
          )}
          {field('hashtags', 'Hashtags (separated by spaces)')}
        </>
      );
    }
    case 'stat_card':
      return (
        <>
          {field('headline', 'Headline (on the image)')}
          {field('caption', 'Caption', 4)}
        </>
      );
    case 'story':
      return (
        <>
          {STATISTICS_ENABLED && (
            <label className="field">
              <span>Statistic on the image</span>
              <select
                value={draft.stat_id === null ? '' : String(draft.stat_id)}
                onChange={(e) => setDraft({ ...draft, stat_id: e.target.value ? Number(e.target.value) : null })}
              >
                <option value="">None</option>
                {stats.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.value}: {s.claim.slice(0, 70)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {field('hook', 'Hook (large text)')}
          {field('body', 'Body', 3)}
          {field('call_to_action', 'Button text')}
        </>
      );
    case 'email_blurb':
      return (
        <>
          {field('subject', 'Subject')}
          {field('body', 'Body', 9)}
        </>
      );
  }
}

export function ItemCard({ item, stats, locked, onSaved, onDeleted }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => draftFrom(item));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ item: Item }>(`/items/${item.id}`, { method: 'PUT', body: payloadFrom(item, draft) });
      onSaved(r.item);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className={`card item${item.flag ? ' flagged' : ''}`} id={`item-${item.id}`}>
      <header className="item-head">
        <h4>
          {FORMAT_LABEL[item.format]}
          {item.edited_at && <span className="pill pill-quiet">Edited</span>}
        </h4>
        {!editing && !locked && (
          <div className="item-tools">
            <button
              type="button"
              className="btn btn-small"
              onClick={() => {
                setDraft(draftFrom(item));
                setEditing(true);
              }}
            >
              Edit
            </button>
            <button
              type="button"
              className="btn btn-small btn-quiet"
              onClick={async () => {
                if (!confirm('Remove this item from the kit?')) return;
                try {
                  await api(`/items/${item.id}`, { method: 'DELETE' });
                  onDeleted();
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
            >
              Remove
            </button>
          </div>
        )}
      </header>

      {item.flag && (
        <div className="flag" role="alert">
          <strong>{FLAG_LABEL[item.flag]}</strong>
          {item.flag_detail && (
            <p className="prewrap small">
              {STATISTICS_ENABLED ? item.flag_detail : item.flag_detail.replaceAll(' is not in an approved statistic', '')}
            </p>
          )}
        </div>
      )}

      {editing ? (
        <form className="stack" onSubmit={save}>
          <Editor item={item} stats={stats} draft={draft} setDraft={setDraft} />
          {STATISTICS_ENABLED ? (
            <p className="small muted">
              Numbers must come from approved statistics: type <code>{'{{stat:ID}}'}</code> to insert one, and <code>{'{{link}}'}</code> for the
              campaign link. Saving runs the number check again.
            </p>
          ) : (
            <p className="small muted">
              Type <code>{'{{link}}'}</code> for the campaign link.
            </p>
          )}
          {error && <p className="error">{error}</p>}
          <div className="actions">
            <button className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <ReadView item={item} stats={stats} />
          <Sources ids={item.stat_ids} stats={stats} />
          {error && <p className="error">{error}</p>}
        </>
      )}
    </article>
  );
}
