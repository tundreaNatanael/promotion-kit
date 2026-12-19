// Reading shares back: for the member's feed and history, and for an admin's view of a person.

import type { SocialNetwork } from './networks';

export interface ShareTargetView {
  id: number;
  network: SocialNetwork;
  account_name: string | null;
  status: 'pending' | 'posting' | 'posted' | 'failed';
  url: string | null;
  error: string | null;
  text: string;
  media_url: string | null;
  media_type: 'image' | 'video' | null;
}

export interface ShareView {
  id: number;
  member_id: number;
  post_id: number | null;
  campaign_id: number | null;
  campaign_name: string | null;
  status: 'running' | 'done' | 'partial' | 'failed';
  created_at: string;
  finished_at: string | null;
  targets: ShareTargetView[];
}

/** A member's shares, newest first, with their targets. `shareId` narrows to one. */
export async function listShares(db: D1Database, memberId: number, opts: { shareId?: number; limit?: number } = {}): Promise<ShareView[]> {
  const limit = opts.limit ?? 50;
  const where = opts.shareId ? 's.member_id = ?1 AND s.id = ?2' : 's.member_id = ?1';
  const [shares, targets] = await db.batch([
    db
      .prepare(
        `SELECT s.id, s.member_id, s.post_id, s.campaign_id, c.name AS campaign_name, s.status, s.created_at, s.finished_at
         FROM member_shares s LEFT JOIN campaigns c ON c.id = s.campaign_id
         WHERE ${where} ORDER BY s.id DESC LIMIT ?3`,
      )
      .bind(memberId, opts.shareId ?? 0, limit),
    db
      .prepare(
        `SELECT t.id, t.share_id, t.network, t.account_name, t.status, t.url, t.error, t.text, t.media_url, t.media_type
         FROM member_share_targets t
         WHERE t.share_id IN (SELECT s.id FROM member_shares s WHERE ${where} ORDER BY s.id DESC LIMIT ?3)
         ORDER BY t.id`,
      )
      .bind(memberId, opts.shareId ?? 0, limit),
  ]);
  const byShare = new Map<number, ShareTargetView[]>();
  for (const t of targets.results as (ShareTargetView & { share_id: number })[]) {
    const { share_id, ...rest } = t;
    byShare.set(share_id, [...(byShare.get(share_id) ?? []), rest]);
  }
  return (shares.results as Omit<ShareView, 'targets'>[]).map((s) => ({ ...s, targets: byShare.get(s.id) ?? [] }));
}
