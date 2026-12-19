// Members' connected accounts: connecting (OAuth, and picking a Page after Facebook
// login), storing tokens encrypted, refreshing them, and disconnecting.

import { now } from '../db';
import { HttpError } from '../http';
import { seal, unseal } from './crypto';
import { FAKE_PAGES, fakeProfile, fakeToken, isFakeSocial } from './fake';
import { NetworkError, type AccountProfile, type TokenData } from './http';
import { instagramProfile, metaAuthorizeUrl, metaPages, metaUserToken, pageProfile, pageToken, type MetaPage } from './meta';
import { SOCIAL_SPEC, type SocialNetwork } from './networks';
import { threadsAuthorizeUrl, threadsProfile, threadsRefresh, threadsToken } from './threads';
import { pkce, xAuthorizeUrl, xProfile, xRefresh, xToken } from './x';

export interface AccountRow {
  id: number;
  member_id: number;
  network: SocialNetwork;
  external_id: string;
  name: string;
  handle: string | null;
  avatar_url: string | null;
  profile_url: string | null;
  token: string;
  token_expires_at: string | null;
  status: 'connected' | 'reauth_required';
  status_detail: string | null;
  connected_at: string;
  updated_at: string;
}

/** An account as the app shows it: never the token. */
export type SocialAccount = Omit<AccountRow, 'token' | 'member_id'>;

const PUBLIC_COLUMNS = 'id, network, external_id, name, handle, avatar_url, profile_url, token_expires_at, status, status_detail, connected_at, updated_at';

export async function listAccounts(db: D1Database, memberId: number): Promise<SocialAccount[]> {
  const r = await db.prepare(`SELECT ${PUBLIC_COLUMNS} FROM social_accounts WHERE member_id = ? ORDER BY id`).bind(memberId).all<SocialAccount>();
  return r.results;
}

export async function getAccount(db: D1Database, id: number): Promise<AccountRow | null> {
  return db.prepare('SELECT * FROM social_accounts WHERE id = ?').bind(id).first<AccountRow>();
}

const isoExpiry = (token: TokenData) => (token.expires_at ? new Date(token.expires_at * 1000).toISOString() : null);

/** Connect (or reconnect) a member's account for one network. One account per network. */
export async function saveAccount(env: Env, memberId: number, network: SocialNetwork, profile: AccountProfile, token: TokenData): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO social_accounts (member_id, network, external_id, name, handle, avatar_url, profile_url, token, token_expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (member_id, network) DO UPDATE SET
       external_id = excluded.external_id, name = excluded.name, handle = excluded.handle, avatar_url = excluded.avatar_url,
       profile_url = excluded.profile_url, token = excluded.token, token_expires_at = excluded.token_expires_at,
       status = 'connected', status_detail = NULL, connected_at = excluded.connected_at, updated_at = excluded.updated_at`,
  )
    .bind(memberId, network, profile.external_id, profile.name, profile.handle, profile.avatar_url, profile.profile_url, await seal(env, token), isoExpiry(token))
    .run();
}

export async function markReauth(db: D1Database, accountId: number, detail: string): Promise<void> {
  await db.prepare("UPDATE social_accounts SET status = 'reauth_required', status_detail = ?, updated_at = ? WHERE id = ?").bind(detail, now(), accountId).run();
}

/**
 * The account's token, refreshed first when it is close to expiry (X every two hours,
 * Threads every 60 days), as luster's ensureFreshToken does before each post.
 */
export async function freshToken(env: Env, account: AccountRow): Promise<TokenData> {
  const token = await unseal<TokenData>(env, account.token);
  const fresh = account.network === 'x' ? await xRefresh(env, token) : account.network === 'threads' ? await threadsRefresh(token) : null;
  if (!fresh) return token;
  await env.DB.prepare('UPDATE social_accounts SET token = ?, token_expires_at = ?, updated_at = ? WHERE id = ?')
    .bind(await seal(env, fresh), isoExpiry(fresh), now(), account.id)
    .run();
  return fresh;
}

// --- Connecting -------------------------------------------------------------------

/** Where the networks send members back to, and fetch post media from. */
export function publicBase(env: Pick<Env, 'PUBLIC_URL'>, request: Request): string {
  return (env.PUBLIC_URL || new URL(request.url).origin).replace(/\/+$/, '');
}

/** Facebook and Instagram both sign in with Facebook, so they share one redirect URI. */
const callbackNetwork = (network: SocialNetwork) => (network === 'instagram' ? 'facebook' : network);

export const redirectUri = (base: string, network: SocialNetwork) => `${base}/api/social/callback/${callbackNetwork(network)}`;

const STATE_MINUTES = 15;

function randomId(bytes = 24): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Start connecting: remember the state, and return where to send the member. */
export async function beginConnect(env: Env, request: Request, memberId: number, network: SocialNetwork): Promise<string> {
  const state = randomId();
  const { verifier, challenge } = network === 'x' ? await pkce() : { verifier: null, challenge: '' };
  const base = publicBase(env, request);
  const uri = redirectUri(base, network);
  // Build the URL first, so a missing app id fails before anything is stored.
  const target = isFakeSocial(env)
    ? `/app/sample-consent?${new URLSearchParams({ network, state })}`
    : network === 'x'
      ? xAuthorizeUrl(env, uri, state, challenge)
      : network === 'threads'
        ? threadsAuthorizeUrl(env, uri, state)
        : metaAuthorizeUrl(env, uri, state);
  const expires = new Date(Date.now() + STATE_MINUTES * 60_000).toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM oauth_states WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"),
    env.DB.prepare('INSERT INTO oauth_states (state, member_id, network, verifier, expires_at) VALUES (?, ?, ?, ?, ?)').bind(state, memberId, network, verifier, expires),
  ]);
  return target;
}

/**
 * Finish connecting, from the network's redirect. Returns where to send the member:
 * the Accounts page, or the Page picker after Facebook login.
 */
export async function completeConnect(env: Env, request: Request, memberId: number, callback: string, url: URL): Promise<string> {
  const stateValue = url.searchParams.get('state') ?? '';
  const state = await env.DB.prepare('SELECT * FROM oauth_states WHERE state = ?')
    .bind(stateValue)
    .first<{ state: string; member_id: number; network: SocialNetwork; verifier: string | null; expires_at: string }>();
  if (state) await env.DB.prepare('DELETE FROM oauth_states WHERE state = ?').bind(stateValue).run();
  if (!state || state.member_id !== memberId || Date.parse(state.expires_at) < Date.now() || callbackNetwork(state.network) !== callback) {
    throw new NetworkError('That connection link has expired or was not started here. Please try again.');
  }
  const network = state.network;
  const label = SOCIAL_SPEC[network].label;
  if (url.searchParams.get('error')) {
    throw new NetworkError(url.searchParams.get('error') === 'access_denied' ? `You cancelled connecting ${label}.` : `${label} did not connect: ${url.searchParams.get('error_description') ?? url.searchParams.get('error')}.`);
  }
  const code = url.searchParams.get('code');
  if (!code) throw new NetworkError(`${label} did not send a sign-in code. Please try again.`);
  const fake = isFakeSocial(env);
  const uri = redirectUri(publicBase(env, request), network);

  if (network === 'x' || network === 'threads') {
    let token: TokenData;
    let profile: AccountProfile;
    if (fake) {
      token = fakeToken(network);
      profile = fakeProfile(network);
    } else if (network === 'x') {
      token = await xToken(env, code, uri, state.verifier ?? '');
      profile = await xProfile(token.access_token);
    } else {
      token = await threadsToken(env, code, uri);
      profile = await threadsProfile(token.access_token);
    }
    await saveAccount(env, memberId, network, profile, token);
    return `/app/accounts?connected=${network}`;
  }

  // Facebook login, for a Page or for the Instagram account linked to one.
  const pages = fake ? FAKE_PAGES : await metaPages(env, await metaUserToken(env, code, uri));
  const options = network === 'instagram' ? pages.filter((p) => p.instagram) : pages;
  if (!options.length) {
    throw new NetworkError(
      network === 'instagram'
        ? 'No Instagram professional account is linked to a Facebook Page you manage. Switch your Instagram account to a professional (Business or Creator) account and link it to a Page, then try again.'
        : 'No Facebook Pages were found. Facebook only lets apps post to Pages, not personal profiles: create a Page, or ask for a role on one, then try again. If you have Pages, make sure you ticked them when Facebook asked.',
    );
  }
  const id = randomId(18);
  await env.DB.prepare('INSERT INTO social_pending (id, member_id, network, options, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, memberId, network, await seal(env, pages), new Date(Date.now() + STATE_MINUTES * 60_000).toISOString())
    .run();
  return `/app/accounts/pick/${id}`;
}

interface PendingRow {
  id: string;
  member_id: number;
  network: 'facebook' | 'instagram';
  options: string;
  expires_at: string;
}

async function loadPending(env: Env, memberId: number, id: string): Promise<{ row: PendingRow; pages: MetaPage[] }> {
  const row = await env.DB.prepare('SELECT * FROM social_pending WHERE id = ? AND member_id = ?').bind(id, memberId).first<PendingRow>();
  if (!row || Date.parse(row.expires_at) < Date.now()) throw new HttpError(404, 'This choice has expired. Connect again from the Accounts page.');
  return { row, pages: await unseal<MetaPage[]>(env, row.options) };
}

/** The Pages (or Instagram accounts) to pick from, without their tokens. */
export async function pendingChoice(env: Env, memberId: number, id: string) {
  const { row, pages } = await loadPending(env, memberId, id);
  const list = row.network === 'instagram' ? pages.filter((p) => p.instagram) : pages;
  return {
    network: row.network,
    options: list.map((p) => ({
      id: row.network === 'instagram' ? p.instagram!.id : p.id,
      page: { id: p.id, name: p.name, picture: p.picture },
      instagram: p.instagram ? { id: p.instagram.id, username: p.instagram.username, picture: p.instagram.picture } : null,
    })),
  };
}

/**
 * Connect the picked Page (or Instagram account). With `also`, connect its partner
 * too: the Instagram account linked to the Page, or the Page behind the Instagram account.
 */
export async function pickPending(env: Env, memberId: number, id: string, optionId: string, also: boolean): Promise<SocialNetwork[]> {
  const { row, pages } = await loadPending(env, memberId, id);
  const page = pages.find((p) => (row.network === 'instagram' ? p.instagram?.id === optionId : p.id === optionId));
  if (!page) throw new HttpError(400, 'Pick one of the listed accounts.');
  const connected: SocialNetwork[] = [];
  if (row.network === 'facebook' || also) {
    await saveAccount(env, memberId, 'facebook', pageProfile(page), pageToken(page));
    connected.push('facebook');
  }
  if (page.instagram && (row.network === 'instagram' || also)) {
    await saveAccount(env, memberId, 'instagram', instagramProfile(page), pageToken(page));
    connected.push('instagram');
  }
  await env.DB.prepare('DELETE FROM social_pending WHERE id = ?').bind(id).run();
  return connected;
}
