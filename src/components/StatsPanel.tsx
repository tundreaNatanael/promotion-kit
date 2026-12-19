import { useState, type FormEvent } from 'react';
import { api, type Stat } from '../api';

interface StatInput {
  claim: string;
  value: string;
  source_title: string;
  source_url: string | null;
  approved: boolean;
}

const EMPTY: StatInput = { claim: '', value: '', source_title: '', source_url: null, approved: false };

function StatForm({ initial, onSave, onCancel }: { initial: StatInput; onSave: (s: StatInput) => Promise<void>; onCancel?: () => void }) {
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSave(form);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack stat-form" onSubmit={submit}>
      <label className="field">
        <span>Claim, word for word</span>
        <textarea rows={3} value={form.claim} onChange={(e) => setForm({ ...form, claim: e.target.value })} required maxLength={1000} />
        <small className="muted">Used exactly as written, in posts and on images.</small>
      </label>
      <div className="field-row">
        <label className="field narrow">
          <span>Headline figure</span>
          <input value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} required maxLength={60} placeholder="e.g. 7 in 10" />
        </label>
        <label className="field">
          <span>Source title</span>
          <input value={form.source_title} onChange={(e) => setForm({ ...form, source_title: e.target.value })} required maxLength={300} />
        </label>
      </div>
      <label className="field">
        <span>Source link</span>
        <input
          type="url"
          value={form.source_url ?? ''}
          onChange={(e) => setForm({ ...form, source_url: e.target.value || null })}
          placeholder="https://"
        />
      </label>
      <label className="check">
        <input type="checkbox" checked={form.approved} onChange={(e) => setForm({ ...form, approved: e.target.checked })} />
        <span>Approved by the hospice for use in kits</span>
      </label>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save statistic'}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-quiet" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

export function StatsPanel({ campaignId, stats, onChange }: { campaignId: number; stats: Stat[]; onChange: () => void }) {
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="stack">
      <p className="muted small">
        Only approved statistics reach Claude, and only as placeholders: the server inserts each claim word for word, with its source. Any
        other number in a generated item flags it for editing.
      </p>
      {error && <p className="error">{error}</p>}
      <ul className="stat-list">
        {stats.map((s) =>
          editing === s.id ? (
            <li key={s.id} className="stat editing">
              <StatForm
                initial={{ claim: s.claim, value: s.value, source_title: s.source_title, source_url: s.source_url, approved: !!s.approved_at }}
                onCancel={() => setEditing(null)}
                onSave={async (input) => {
                  await api(`/stats/${s.id}`, { method: 'PUT', body: input });
                  setEditing(null);
                  onChange();
                }}
              />
            </li>
          ) : (
            <li key={s.id} className={`stat${s.approved_at ? '' : ' unapproved'}`}>
              <div className="stat-value">{s.value}</div>
              <div className="stat-body">
                <p>{s.claim}</p>
                <p className="small muted">
                  Source:{' '}
                  {s.source_url ? (
                    <a href={s.source_url} target="_blank" rel="noreferrer">
                      {s.source_title}
                    </a>
                  ) : (
                    s.source_title
                  )}
                  {' · '}
                  <code>{`{{stat:${s.id}}}`}</code>
                </p>
                <p className="small">
                  {s.approved_at ? (
                    <span className="ok">
                      Approved by {s.approved_by} on {s.approved_at.slice(0, 10)}
                    </span>
                  ) : (
                    <span className="warn">Not approved: Claude won't use it</span>
                  )}
                </p>
              </div>
              <div className="stat-actions">
                <button type="button" className="btn btn-small" onClick={() => setEditing(s.id)}>
                  Edit
                </button>
                <button
                  type="button"
                  className="btn btn-small btn-quiet"
                  onClick={async () => {
                    if (!confirm('Delete this statistic?')) return;
                    try {
                      await api(`/stats/${s.id}`, { method: 'DELETE' });
                      onChange();
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  Delete
                </button>
              </div>
            </li>
          ),
        )}
      </ul>
      {editing === 'new' ? (
        <div className="card inset">
          <StatForm
            initial={EMPTY}
            onCancel={() => setEditing(null)}
            onSave={async (input) => {
              await api(`/campaigns/${campaignId}/stats`, { body: input });
              setEditing(null);
              onChange();
            }}
          />
        </div>
      ) : (
        <button type="button" className="btn" onClick={() => setEditing('new')}>
          Add a statistic
        </button>
      )}
    </div>
  );
}
