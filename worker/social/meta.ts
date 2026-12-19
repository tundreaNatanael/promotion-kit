// Facebook Pages and Instagram, through Facebook Login and the Graph API.
// Ported from ClearView Social's luster (src/lib/services/facebook): the scopes, the
// long-lived token exchange, Pages from /me/accounts with their linked Instagram
// accounts, the feed / photos / videos edges, and Instagram's container, wait, publish.

import { callJson, NetworkError, waitUntilReady, type AccountProfile, type PublishInput, type Published, type TokenData } from './http';

const VERSION = 'v25.0';
const GRAPH = `https://graph.facebook.com/${VERSION}`;
const GRAPH_VIDEO = `https://graph-video.facebook.com/${VERSION}`;

/** What posting to a Page and to its Instagram account needs; nothing for reading insights. */
export const META_SCOPES = [
  'pages_show_list',
  'pages_manage_posts',
  'pages_read_engagement',
  'business_management',
  'instagram_basic',
  'instagram_content_publish',
];

type MetaEnv = Pick<Env, 'FACEBOOK_APP_ID' | 'FACEBOOK_APP_SECRET'>;

function app(env: MetaEnv): { id: string; secret: string } {
  if (!env.FACEBOOK_APP_ID || !env.FACEBOOK_APP_SECRET) {
    throw new NetworkError('Facebook and Instagram are not set up yet: FACEBOOK_APP_ID and FACEBOOK_APP_SECRET are missing.');
  }
  return { id: env.FACEBOOK_APP_ID, secret: env.FACEBOOK_APP_SECRET };
}

/** appsecret_proof: Meta asks for it on every call when "Require App Secret" is on. */
async function proof(secret: string, token: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(token));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function graph<T>(
  env: MetaEnv,
  label: string,
  method: 'GET' | 'POST',
  path: string,
  params: Record<string, string>,
  token: string | null,
  host = GRAPH,
): Promise<T> {
  const body = new URLSearchParams(params);
  if (token) {
    body.set('access_token', token);
    body.set('appsecret_proof', await proof(app(env).secret, token));
  }
  if (method === 'GET') return callJson<T>(label, `${host}${path}?${body}`);
  return callJson<T>(label, `${host}${path}`, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
}

// --- Connecting -------------------------------------------------------------------

export function metaAuthorizeUrl(env: MetaEnv, redirectUri: string, state: string): string {
  const q = new URLSearchParams({
    client_id: app(env).id,
    redirect_uri: redirectUri,
    state,
    response_type: 'code',
    scope: META_SCOPES.join(','),
  });
  return `https://www.facebook.com/${VERSION}/dialog/oauth?${q}`;
}

/** Trade the code for a user token, then for a long-lived one (about 60 days). */
export async function metaUserToken(env: MetaEnv, code: string, redirectUri: string): Promise<string> {
  const { id, secret } = app(env);
  const short = await callJson<{ access_token: string }>(
    'Facebook',
    `${GRAPH}/oauth/access_token?${new URLSearchParams({ client_id: id, client_secret: secret, redirect_uri: redirectUri, code })}`,
  );
  const long = await callJson<{ access_token?: string }>(
    'Facebook',
    `${GRAPH}/oauth/access_token?${new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: id, client_secret: secret, fb_exchange_token: short.access_token })}`,
  ).catch(() => ({ access_token: undefined }));
  return long.access_token ?? short.access_token;
}

/** A Page the member manages, with its token and the Instagram account linked to it. */
export interface MetaPage {
  id: string;
  name: string;
  picture: string | null;
  /** Page token. Made from a long-lived user token, it does not expire. */
  token: string;
  instagram: { id: string; username: string; name: string | null; picture: string | null } | null;
}

interface AccountsReply {
  data: {
    id: string;
    name: string;
    access_token: string;
    picture?: { data?: { url?: string } };
    instagram_business_account?: { id: string; username?: string; name?: string; profile_picture_url?: string };
  }[];
}

export async function metaPages(env: MetaEnv, userToken: string): Promise<MetaPage[]> {
  const r = await graph<AccountsReply>(
    env,
    'Facebook',
    'GET',
    '/me/accounts',
    { fields: 'id,name,access_token,picture{url},instagram_business_account{id,username,name,profile_picture_url}', limit: '100' },
    userToken,
  );
  return r.data.map((p) => ({
    id: String(p.id),
    name: p.name,
    picture: p.picture?.data?.url ?? null,
    token: p.access_token,
    instagram: p.instagram_business_account
      ? {
          id: String(p.instagram_business_account.id),
          username: p.instagram_business_account.username ?? '',
          name: p.instagram_business_account.name ?? null,
          picture: p.instagram_business_account.profile_picture_url ?? null,
        }
      : null,
  }));
}

export function pageProfile(page: MetaPage): AccountProfile {
  return { external_id: page.id, name: page.name, handle: null, avatar_url: page.picture, profile_url: `https://www.facebook.com/${page.id}` };
}

export function instagramProfile(page: MetaPage): AccountProfile {
  const ig = page.instagram!;
  return {
    external_id: ig.id,
    name: ig.name || ig.username,
    handle: ig.username || null,
    avatar_url: ig.picture,
    profile_url: ig.username ? `https://www.instagram.com/${ig.username}` : null,
  };
}

/** Page tokens carry no expiry, so there is nothing to refresh: a dead one needs a reconnect. */
export const pageToken = (page: MetaPage): TokenData => ({ access_token: page.token });

// --- Posting ----------------------------------------------------------------------

/** A Page post: text and link on the feed, a picture on /photos, a video on /videos. */
export async function publishFacebook(env: MetaEnv, pageId: string, token: string, input: PublishInput): Promise<Published> {
  const { text, media, link } = input;
  if (media?.type === 'video') {
    const r = await graph<{ id: string }>(
      env,
      'Facebook',
      'POST',
      `/${pageId}/videos`,
      { file_url: media.url, description: text, published: 'true' },
      token,
      GRAPH_VIDEO,
    );
    return { id: r.id, url: `https://www.facebook.com/${pageId}/videos/${r.id}` };
  }
  if (media) {
    const r = await graph<{ id: string; post_id?: string }>(
      env,
      'Facebook',
      'POST',
      `/${pageId}/photos`,
      { url: media.url, caption: text, published: 'true' },
      token,
    );
    return { id: r.post_id ?? r.id, url: `https://www.facebook.com/${r.post_id ?? r.id}` };
  }
  const r = await graph<{ id: string }>(env, 'Facebook', 'POST', `/${pageId}/feed`, { message: text, ...(link ? { link } : {}) }, token);
  return { id: r.id, url: `https://www.facebook.com/${r.id}` };
}

/** Instagram builds the post in the background: make the container, wait for it, publish. */
export async function publishInstagram(env: MetaEnv, igId: string, token: string, input: PublishInput): Promise<Published> {
  const { text, media } = input;
  if (!media) throw new NetworkError('Instagram posts need an image or a video.');
  const caption = [...text].slice(0, 2200).join('');
  const container = await graph<{ id: string }>(
    env,
    'Instagram',
    'POST',
    `/${igId}/media`,
    media.type === 'video' ? { media_type: 'REELS', video_url: media.url, caption } : { image_url: media.url, caption },
    token,
  );
  await waitUntilReady(
    async () => {
      const s = await graph<{ status_code?: string; status?: string }>(env, 'Instagram', 'GET', `/${container.id}`, { fields: 'status_code,status' }, token);
      return { status: s.status_code ?? null, detail: s.status ?? null };
    },
    { label: 'Your Instagram post', budgetMs: media.type === 'video' ? 5 * 60_000 : 60_000, ready: ['FINISHED', 'PUBLISHED'], failed: ['ERROR', 'EXPIRED'] },
  );
  const post = await graph<{ id: string }>(env, 'Instagram', 'POST', `/${igId}/media_publish`, { creation_id: container.id }, token);
  // The post is live from here: a missing permalink must not turn it into a failure.
  const permalink = await graph<{ permalink?: string }>(env, 'Instagram', 'GET', `/${post.id}`, { fields: 'permalink' }, token)
    .then((r) => r.permalink ?? null)
    .catch(() => null);
  return { id: post.id, url: permalink };
}
