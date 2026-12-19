import { useState, type FormEvent } from 'react';
import type { Campaign } from '../api';

export type CampaignInput = Omit<Campaign, 'id'>;

interface Props {
  initial?: CampaignInput;
  submitLabel: string;
  onSubmit: (input: CampaignInput) => Promise<void>;
}

const EMPTY: CampaignInput = { name: '', message: '', landing_url: null, starts_on: null, ends_on: null };

export function CampaignForm({ initial = EMPTY, submitLabel, onSubmit }: Props) {
  const [form, setForm] = useState<CampaignInput>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const set = (key: keyof CampaignInput) => (e: { target: { value: string } }) => {
    setSaved(false);
    setForm({ ...form, [key]: e.target.value || (key === 'name' || key === 'message' ? '' : null) });
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(form);
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <label className="field">
        <span>Campaign name</span>
        <input value={form.name} onChange={set('name')} required maxLength={200} />
      </label>
      <label className="field">
        <span>Campaign message</span>
        <textarea value={form.message} onChange={set('message')} required rows={6} maxLength={4000} />
        <small className="muted">The hospice's own words. Claude writes every item from this message.</small>
      </label>
      <label className="field">
        <span>Campaign page (landing URL)</span>
        <input type="url" value={form.landing_url ?? ''} onChange={set('landing_url')} placeholder="https://" />
        <small className="muted">Links in the kit point here, with UTM tags added.</small>
      </label>
      <div className="field-row">
        <label className="field">
          <span>Starts on</span>
          <input type="date" value={form.starts_on ?? ''} onChange={set('starts_on')} />
        </label>
        <label className="field">
          <span>Ends on</span>
          <input type="date" value={form.ends_on ?? ''} onChange={set('ends_on')} />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : submitLabel}
        </button>
        {saved && <span className="ok">Saved</span>}
      </div>
    </form>
  );
}
