// X, through OAuth 2.0 with PKCE and the v2 API.
// Posting is ported from ClearView Social's luster (src/lib/services/twitter): media goes
// up through the v2 upload (initialize, append in 5 MB chunks, finalize, then wait for a
// video to finish processing), and the post is POST /2/tweets. Luster signs with
// OAuth 1.0a; here members connect with OAuth 2.0, which the same v2 endpoints accept.

import { callJson, NetworkError, sleep, type AccountProfile, type PublishInput, type PublishMedia, type Published, type TokenData } from './http';

const API = 'https://api.x.com';
const SCOPES = 'tweet.read tweet.write users.read media.write offline.access';
const CHUNK_BYTES = 5_000_000;
const VIDEO_PROCESSING_MS = 150_000;
/** Access tokens last two hours; refresh one with less than this left. */
const REFRESH_WINDOW_S = 5 * 60;

type XEnv = Pick<Env, 'X_CLIENT_ID' | 'X_CLIENT_SECRET'>;

function app(env: XEnv): { id: string; secret: string } {
  if (!env.X_CLIENT_ID || !env.X_CLIENT_SECRET) throw new NetworkError('X is not set up yet: X_CLIENT_ID and X_CLIENT_SECRET are missing.');
  return { id: env.X_CLIENT_ID, secret: env.X_CLIENT_SECRET };
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A PKCE verifier and its S256 challenge. */
export async function pkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: b64url(new Uint8Array(digest)) };
}

export function xAuthorizeUrl(env: XEnv, redirectUri: string, state: string, challenge: string): string {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: app(env).id,
    redirect_uri: redirectUri,
    scope: SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  return `https://x.com/i/oauth2/authorize?${q}`;
}

interface TokenReply {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

async function tokenCall(env: XEnv, params: Record<string, string>): Promise<TokenData> {
  const { id, secret } = app(env);
  const r = await callJson<TokenReply>('X', `${API}/2/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${btoa(`${id}:${secret}`)}` },
    body: new URLSearchParams(params),
  });
  return {
    access_token: r.access_token,
    refresh_token: r.refresh_token,
    expires_at: r.expires_in ? Math.floor(Date.now() / 1000) + r.expires_in : undefined,
  };
}

export function xToken(env: XEnv, code: string, redirectUri: string, verifier: string): Promise<TokenData> {
  return tokenCall(env, { code, grant_type: 'authorization_code', redirect_uri: redirectUri, code_verifier: verifier });
}

/**
 * A fresh token when the stored one is close to expiry, or null when it is fine.
 * X turns the refresh token over on every refresh, so the caller must store the result.
 */
export async function xRefresh(env: XEnv, token: TokenData): Promise<TokenData | null> {
  if (!token.expires_at || token.expires_at - Date.now() / 1000 > REFRESH_WINDOW_S) return null;
  if (!token.refresh_token) throw new NetworkError('Your X connection has expired. Please connect X again.', true);
  try {
    const fresh = await tokenCall(env, { grant_type: 'refresh_token', refresh_token: token.refresh_token });
    return { ...fresh, refresh_token: fresh.refresh_token ?? token.refresh_token };
  } catch (err) {
    // A refused refresh means the grant is gone: only reconnecting fixes it.
    throw new NetworkError(err instanceof Error ? err.message : 'X refused to refresh the connection.', true);
  }
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

export async function xProfile(token: string): Promise<AccountProfile> {
  const r = await callJson<{ data: { id: string; name: string; username: string; profile_image_url?: string } }>(
    'X',
    `${API}/2/users/me?user.fields=profile_image_url`,
    { headers: bearer(token) },
  );
  return {
    external_id: String(r.data.id),
    name: r.data.name,
    handle: r.data.username,
    avatar_url: r.data.profile_image_url ?? null,
    profile_url: `https://x.com/${r.data.username}`,
  };
}

interface UploadReply {
  data?: { id?: string; processing_info?: { state?: string; check_after_secs?: number; error?: { message?: string; name?: string } } };
}

/** Upload an image or video from R2 to X and return its media id. */
async function uploadMedia(media: MediaBucket, token: string, file: PublishMedia): Promise<string> {
  const head = await media.head(file.key);
  if (!head) throw new NetworkError('The image or video of this post is no longer stored.');
  const contentType = head.httpMetadata?.contentType ?? (file.type === 'video' ? 'video/mp4' : 'image/png');
  const category = file.type === 'video' ? 'tweet_video' : contentType === 'image/gif' ? 'tweet_gif' : 'tweet_image';

  const init = await callJson<UploadReply>('X', `${API}/2/media/upload/initialize`, {
    method: 'POST',
    headers: { ...bearer(token), 'content-type': 'application/json' },
    body: JSON.stringify({ media_type: contentType, total_bytes: head.size, media_category: category }),
  });
  const id = init.data?.id;
  if (!id) throw new NetworkError('X did not return a media id for the upload. Please try again.');

  for (let offset = 0, segment = 0; offset < head.size; offset += CHUNK_BYTES, segment++) {
    const part = await media.get(file.key, { range: { offset, length: Math.min(CHUNK_BYTES, head.size - offset) } });
    if (!part) throw new NetworkError('The image or video of this post could not be read.');
    const form = new FormData();
    form.set('media', new Blob([await part.arrayBuffer()], { type: contentType }));
    form.set('segment_index', String(segment));
    await callJson<unknown>('X', `${API}/2/media/upload/${id}/append`, { method: 'POST', headers: bearer(token), body: form }).catch((err) => {
      // A successful append answers with an empty body, which callJson reads as null.
      if (err instanceof NetworkError && err.message.includes('could not read')) return null;
      throw err;
    });
  }

  let reply = await callJson<UploadReply>('X', `${API}/2/media/upload/${id}/finalize`, { method: 'POST', headers: bearer(token) });
  const deadline = Date.now() + VIDEO_PROCESSING_MS;
  // Video is processed after upload: wait the time X asks for between checks.
  while (reply.data?.processing_info && reply.data.processing_info.state !== 'succeeded') {
    const info = reply.data.processing_info;
    if (info.state === 'failed') throw new NetworkError(`X could not process the video: ${info.error?.message ?? info.error?.name ?? 'no reason given'}.`);
    const left = deadline - Date.now();
    if (left <= 0) throw new NetworkError('X did not finish processing the video in time. Please try again.');
    await sleep(Math.min((info.check_after_secs ?? 1) * 1000, left));
    reply = await callJson<UploadReply>('X', `${API}/2/media/upload?${new URLSearchParams({ command: 'STATUS', media_id: id })}`, { headers: bearer(token) });
  }
  return id;
}

type MediaBucket = Pick<R2Bucket, 'head' | 'get'>;

export async function publishX(media: MediaBucket, token: string, handle: string | null, input: PublishInput): Promise<Published> {
  const mediaIds = input.media ? [await uploadMedia(media, token, input.media)] : [];
  if (!input.text && !mediaIds.length) throw new NetworkError('An X post needs text or an image or video.');
  const r = await callJson<{ data: { id: string } }>('X', `${API}/2/tweets`, {
    method: 'POST',
    headers: { ...bearer(token), 'content-type': 'application/json' },
    body: JSON.stringify({ ...(input.text ? { text: input.text } : {}), ...(mediaIds.length ? { media: { media_ids: mediaIds } } : {}) }),
  });
  return { id: r.data.id, url: `https://x.com/${handle ?? 'i/web'}/status/${r.data.id}` };
}
