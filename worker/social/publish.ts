// One click on "Share everywhere": a share with one target per network, posted in
// parallel by the SHARE_POST Workflow (or inline when the binding is missing).
// A target is posted at most once: a step that fails is never retried, because a
// network may have published the post before the error, and a retry would post it twice.

import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { now } from '../db';
import { freshToken, getAccount, markReauth } from './accounts';
import { fakePublish, isFakeSocial } from './fake';
import { NetworkError, type PublishInput, type Published } from './http';
import { imageSize } from './image-size';
import { publishFacebook, publishInstagram } from './meta';
import { extensionOf, INSTAGRAM_ASPECT, shareStatus, SOCIAL_SPEC, type SocialNetwork } from './networks';
import { publishThreads } from './threads';
import { publishX } from './x';

interface TargetRow {
  id: number;
  share_id: number;
  network: SocialNetwork;
  account_id: number | null;
  text: string;
  media_url: string | null;
  media_type: 'image' | 'video' | null;
  link_url: string | null;
  status: 'pending' | 'posting' | 'posted' | 'failed';
  base_url: string;
}

/** A target still "posting" this long after it started was lost (the Worker stopped mid-post). */
const LOST_AFTER_MS = 15 * 60_000;

const isLocalHost = (base: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|[^/]+\.localhost)(:\d+)?$/i.test(base);

async function checkInstagramShape(env: Env, key: string): Promise<void> {
  const head = await env.MEDIA.get(key, { range: { offset: 0, length: 256 * 1024 } });
  if (!head) return;
  const size = imageSize(new Uint8Array(await head.arrayBuffer()));
  if (!size || !size.width || !size.height) return; // unreadable: let Instagram decide
  const ratio = size.width / size.height;
  if (ratio < INSTAGRAM_ASPECT.min || ratio > INSTAGRAM_ASPECT.max) {
    throw new NetworkError('Instagram does not take pictures this shape. Use one between 4:5 (tall) and 1.91:1 (wide).');
  }
}

async function send(env: Env, t: TargetRow): Promise<Published> {
  const account = t.account_id ? await getAccount(env.DB, t.account_id) : null;
  const label = SOCIAL_SPEC[t.network].label;
  if (!account) throw new NetworkError(`Your ${label} account was disconnected before this post went out.`);
  if (account.status === 'reauth_required') throw new NetworkError(`Your ${label} connection has expired. Connect ${label} again on the Accounts page.`);

  const input: PublishInput = {
    text: t.text,
    link: t.link_url,
    media:
      t.media_url && t.media_type
        ? {
            type: t.media_type,
            url: new URL(t.media_url, t.base_url).toString(),
            key: t.media_url.replace(/^\/media\//, ''),
            ext: extensionOf(t.media_url),
          }
        : null,
  };
  if (t.network === 'instagram' && input.media?.type === 'image') await checkInstagramShape(env, input.media.key);
  if (isFakeSocial(env)) return fakePublish(t.network, input);

  // Meta and Threads download the file from us; X gets the bytes uploaded.
  if (input.media && t.network !== 'x' && isLocalHost(t.base_url)) {
    throw new NetworkError(
      `${label} downloads the image or video from this app, and ${new URL(t.base_url).host} can't be reached from the internet. Set PUBLIC_URL to the app's public address.`,
    );
  }
  const token = await freshToken(env, account);
  switch (t.network) {
    case 'facebook':
      return publishFacebook(env, account.external_id, token.access_token, input);
    case 'instagram':
      return publishInstagram(env, account.external_id, token.access_token, input);
    case 'threads':
      return publishThreads(account.external_id, token.access_token, input);
    case 'x':
      return publishX(env.MEDIA, token.access_token, account.handle, input);
  }
}

/** Post one target and record the outcome. Never throws; returns the final status. */
export async function publishTarget(env: Env, targetId: number): Promise<string> {
  const t = await env.DB.prepare(
    'SELECT t.*, s.base_url FROM member_share_targets t JOIN member_shares s ON s.id = t.share_id WHERE t.id = ?',
  )
    .bind(targetId)
    .first<TargetRow>();
  if (!t) return 'failed';
  // Claim it, so a replayed step never posts the same target twice.
  const claimed = await env.DB.prepare("UPDATE member_share_targets SET status = 'posting', started_at = ? WHERE id = ? AND status = 'pending'")
    .bind(now(), t.id)
    .run();
  if (!claimed.meta.changes) return t.status;

  try {
    const posted = await send(env, t);
    await env.DB.prepare("UPDATE member_share_targets SET status = 'posted', external_id = ?, url = ?, error = NULL, finished_at = ? WHERE id = ?")
      .bind(posted.id, posted.url, now(), t.id)
      .run();
    return 'posted';
  } catch (err) {
    const label = SOCIAL_SPEC[t.network].label;
    const message = err instanceof NetworkError ? err.message : `Something went wrong posting to ${label}.`;
    if (!(err instanceof NetworkError)) console.error(`Posting target ${t.id} to ${t.network} failed`, err);
    if (err instanceof NetworkError && err.reauth && t.account_id) {
      await markReauth(env.DB, t.account_id, message);
    }
    const shown = err instanceof NetworkError && err.reauth ? `${message} Connect ${label} again on the Accounts page.` : message;
    await env.DB.prepare("UPDATE member_share_targets SET status = 'failed', error = ?, finished_at = ? WHERE id = ?").bind(shown, now(), t.id).run();
    return 'failed';
  }
}

/**
 * Settle a share from its targets. Targets lost mid-post are marked failed, with a
 * warning that the post may have gone out anyway.
 */
export async function settleShare(db: D1Database, shareId: number): Promise<void> {
  const lostBefore = new Date(Date.now() - LOST_AFTER_MS).toISOString();
  await db
    .prepare(
      `UPDATE member_share_targets SET status = 'failed', finished_at = ?,
         error = 'We lost track of this post while it was being sent. Check your account before sharing again: it may have gone out.'
       WHERE share_id = ? AND status IN ('pending', 'posting') AND coalesce(started_at, '') < ?
         AND (SELECT created_at FROM member_shares WHERE id = ?) < ?`,
    )
    .bind(now(), shareId, lostBefore, shareId, lostBefore)
    .run();
  const r = await db.prepare('SELECT status FROM member_share_targets WHERE share_id = ?').bind(shareId).all<{ status: string }>();
  const status = shareStatus(r.results.map((x) => x.status));
  if (status !== 'running') {
    await db.prepare("UPDATE member_shares SET status = ?, finished_at = coalesce(finished_at, ?) WHERE id = ? AND status = 'running'").bind(status, now(), shareId).run();
  }
}

async function targetIds(db: D1Database, shareId: number): Promise<number[]> {
  const r = await db.prepare('SELECT id FROM member_share_targets WHERE share_id = ? ORDER BY id').bind(shareId).all<{ id: number }>();
  return r.results.map((x) => x.id);
}

export interface SharePostParams {
  shareId: number;
}

export class SharePostWorkflow extends WorkflowEntrypoint<Env, SharePostParams> {
  async run(event: WorkflowEvent<SharePostParams>, step: WorkflowStep): Promise<void> {
    const { shareId } = event.payload;
    const ids = await step.do('targets', () => targetIds(this.env.DB, shareId));
    // Each network is its own step, in parallel. No retries: see the note at the top.
    await Promise.all(
      ids.map((id) => step.do(`post target ${id}`, { retries: { limit: 0, delay: '1 second' }, timeout: '10 minutes' }, () => publishTarget(this.env, id))),
    );
    await step.do('settle', () => settleShare(this.env.DB, shareId));
  }
}

/** Start posting: as a Workflow when the binding works, otherwise inline. */
export async function startShare(env: Env, exec: ExecutionContext, shareId: number): Promise<string | null> {
  if (env.SHARE_POST) {
    try {
      const instance = await env.SHARE_POST.create({ id: `share-${shareId}-${crypto.randomUUID()}`, params: { shareId } });
      return instance.id;
    } catch (err) {
      console.warn('SHARE_POST Workflow unavailable; posting inline instead.', err);
    }
  }
  exec.waitUntil(
    (async () => {
      await Promise.all((await targetIds(env.DB, shareId)).map((id) => publishTarget(env, id)));
      await settleShare(env.DB, shareId);
    })(),
  );
  return null;
}
