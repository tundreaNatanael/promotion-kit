// Threads, through its own OAuth and Graph API.
// Ported from ClearView Social's luster (src/lib/threads): the authorize link, the
// code and long-lived token exchanges, the refresh, and posting as a container that
// must report FINISHED before it is published (CSPD-2710), then the permalink.

import { THREADS_TEXT_MAX, threadsText } from './networks';
import { callJson, NetworkError, waitUntilReady, type AccountProfile, type PublishInput, type Published, type TokenData } from './http';

const GRAPH = 'https://graph.threads.net';
const SCOPES = 'threads_basic,threads_content_publish';
/** Refresh a token with less than this left (it lasts 60 days). */
const REFRESH_WINDOW_S = 7 * 86400;

type ThreadsEnv = Pick<Env, 'THREADS_APP_ID' | 'THREADS_APP_SECRET'>;

function app(env: ThreadsEnv): { id: string; secret: string } {
  if (!env.THREADS_APP_ID || !env.THREADS_APP_SECRET) {
    throw new NetworkError('Threads is not set up yet: THREADS_APP_ID and THREADS_APP_SECRET are missing.');
  }
  return { id: env.THREADS_APP_ID, secret: env.THREADS_APP_SECRET };
}

export function threadsAuthorizeUrl(env: ThreadsEnv, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ client_id: app(env).id, redirect_uri: redirectUri, scope: SCOPES, response_type: 'code', state });
  return `https://threads.net/oauth/authorize?${q}`;
}

const expiresAt = (expiresIn: unknown) => (typeof expiresIn === 'number' ? Math.floor(Date.now() / 1000) + expiresIn : undefined);

/** Trade the code for a short-lived token, then for a long-lived one (60 days). */
export async function threadsToken(env: ThreadsEnv, code: string, redirectUri: string): Promise<TokenData> {
  const { id, secret } = app(env);
  const short = await callJson<{ access_token: string; user_id: string }>('Threads', `${GRAPH}/oauth/access_token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, client_secret: secret, code, grant_type: 'authorization_code', redirect_uri: redirectUri }),
  });
  const long = await callJson<{ access_token: string; expires_in?: number }>(
    'Threads',
    `${GRAPH}/access_token?${new URLSearchParams({ grant_type: 'th_exchange_token', client_secret: secret, access_token: short.access_token })}`,
  ).catch(() => null);
  return long ? { access_token: long.access_token, expires_at: expiresAt(long.expires_in) } : { access_token: short.access_token, expires_at: expiresAt(3600) };
}

export async function threadsProfile(token: string): Promise<AccountProfile> {
  const me = await callJson<{ id: string; username?: string; name?: string; threads_profile_picture_url?: string }>(
    'Threads',
    `${GRAPH}/v1.0/me?${new URLSearchParams({ fields: 'id,username,name,threads_profile_picture_url', access_token: token })}`,
  );
  return {
    external_id: String(me.id),
    name: me.name || me.username || 'Threads profile',
    handle: me.username ?? null,
    avatar_url: me.threads_profile_picture_url ?? null,
    profile_url: me.username ? `https://www.threads.net/@${me.username}` : null,
  };
}

/** A fresh token when the stored one is close to expiry, or null when it is fine. Never throws. */
export async function threadsRefresh(token: TokenData): Promise<TokenData | null> {
  if (!token.expires_at || token.expires_at - Date.now() / 1000 > REFRESH_WINDOW_S) return null;
  try {
    const r = await callJson<{ access_token: string; expires_in?: number }>(
      'Threads',
      `${GRAPH}/refresh_access_token?${new URLSearchParams({ grant_type: 'th_refresh_token', access_token: token.access_token })}`,
    );
    return { access_token: r.access_token, expires_at: expiresAt(r.expires_in) };
  } catch {
    return null; // post on what we have; a dead token shows up as a reauth error
  }
}

export async function publishThreads(userId: string, token: string, input: PublishInput): Promise<Published> {
  const text = threadsText(input.text);
  const { media } = input;
  const hasLink = !media && !!input.link;
  if (!text && !media && !hasLink) throw new NetworkError('A Threads post needs text. Please add some and try again.');
  if ([...text].length > THREADS_TEXT_MAX) throw new NetworkError('The text is too long for Threads.');

  const params = new URLSearchParams({ access_token: token, media_type: media ? (media.type === 'video' ? 'VIDEO' : 'IMAGE') : 'TEXT' });
  if (text) params.set('text', text);
  if (media?.type === 'video') params.set('video_url', media.url);
  if (media?.type === 'image') params.set('image_url', media.url);
  const container = await callJson<{ id: string }>('Threads', `${GRAPH}/v1.0/${userId}/threads?${params}`, {
    method: 'POST',
    // As in luster: the link card rides in the body.
    ...(hasLink ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ link_attachment: input.link }) } : {}),
  });

  // Every container, a text one with a link card included, must be FINISHED before publishing.
  await waitUntilReady(
    async () => {
      const s = await callJson<{ status?: string; error_message?: string }>(
        'Threads',
        `${GRAPH}/v1.0/${container.id}?${new URLSearchParams({ fields: 'status,error_message', access_token: token })}`,
      );
      return { status: s.status ?? null, detail: s.error_message ?? null };
    },
    { label: 'Your Threads post', budgetMs: media?.type === 'video' ? 3 * 60_000 : 30_000, ready: ['FINISHED', 'PUBLISHED'], failed: ['ERROR', 'EXPIRED'] },
  );

  const post = await callJson<{ id: string }>(
    'Threads',
    `${GRAPH}/v1.0/${userId}/threads_publish?${new URLSearchParams({ creation_id: container.id, access_token: token })}`,
    { method: 'POST' },
  );

  // Live from here. The new id is often unreadable for a second or two (CSPD-2710): retry briefly, never fail.
  let permalink: string | null = null;
  for (let attempt = 0; attempt < 3 && !permalink; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1500));
    permalink = await callJson<{ permalink?: string }>(
      'Threads',
      `${GRAPH}/v1.0/${post.id}?${new URLSearchParams({ fields: 'permalink', access_token: token })}`,
    )
      .then((r) => r.permalink ?? null)
      .catch(() => null);
  }
  return { id: post.id, url: permalink };
}
