import type { GenerationStatus, KitStatus } from '../api';

export function KitStatusPill({ status, generation }: { status: KitStatus | null; generation: GenerationStatus | null }) {
  if (!status) return <span className="pill">No kit yet</span>;
  if (generation === 'running') return <span className="pill pill-busy">Generating…</span>;
  if (generation === 'failed') return <span className="pill pill-flag">Generation failed</span>;
  if (status === 'live') return <span className="pill pill-live">Live</span>;
  if (status === 'approved') return <span className="pill pill-live">Approved</span>;
  return <span className="pill pill-draft">Draft</span>;
}
