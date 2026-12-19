// What the network clients share: the shapes they trade in, and a JSON fetch that
// turns each network's error bodies into one readable message.

import type { MediaType } from '../posts';

/** A member's credentials for one network, as stored (encrypted) in social_accounts.token. */
export interface TokenData {
  access_token: string;
  refresh_token?: string;
  /** Unix seconds. Missing: the token does not expire (Facebook Page tokens). */
  expires_at?: number;
}

/** Who the connected account is, as the network describes it. */
export interface AccountProfile {
  external_id: string;
  name: string;
  handle: string | null;
  avatar_url: string | null;
  profile_url: string | null;
}

export interface PublishMedia {
  type: MediaType;
  /** Absolute URL the network can fetch (Meta and Threads download it themselves). */
  url: string;
  /** The R2 key, for networks we upload the bytes to (X). */
  key: string;
  ext: string;
}

export interface PublishInput {
  text: string;
  media: PublishMedia | null;
  link: string | null;
}

export interface Published {
  id: string;
  url: string | null;
}

/** A network refused a call. `reauth`: the token is dead, so only reconnecting helps. */
export class NetworkError extends Error {
  constructor(
    message: string,
    public reauth = false,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 30_000;

/** Pull a readable message out of a Meta, Threads or X error body. */
function errorMessage(body: unknown): { message: string | null; code: number | null } {
  if (!body || typeof body !== 'object') return { message: null, code: null };
  const b = body as Record<string, unknown>;
  // Meta and Threads: { error: { message, code, error_subcode, error_user_msg } }
  if (b.error && typeof b.error === 'object') {
    const e = b.error as Record<string, unknown>;
    const message = (e.error_user_msg ?? e.message) as string | undefined;
    return { message: message ?? null, code: typeof e.code === 'number' ? e.code : null };
  }
  // X: { detail, title } or { errors: [{ message }] } or OAuth { error, error_description }
  if (typeof b.detail === 'string') return { message: b.detail, code: null };
  if (Array.isArray(b.errors) && b.errors.length) {
    const first = b.errors[0] as Record<string, unknown>;
    return { message: (first.message ?? first.detail ?? null) as string | null, code: null };
  }
  if (typeof b.error_description === 'string') return { message: b.error_description, code: null };
  if (typeof b.error === 'string') return { message: b.error, code: null };
  return { message: null, code: null };
}

/** Meta's codes for a token that can no longer be used (expired, revoked, password changed). */
const META_DEAD_TOKEN = new Set([102, 190]);

/**
 * Fetch JSON from a network. Large ids (Threads user ids pass 2^53) are kept as
 * strings, as luster does, so they survive JSON.parse.
 */
export async function callJson<T>(label: string, url: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new NetworkError(timedOut ? `${label} did not answer in time. Please try again.` : `Could not reach ${label}.`);
  }
  const raw = await res.text();
  let body: unknown = null;
  try {
    body = raw ? JSON.parse(raw.replace(/("(?:id|user_id)"\s*:\s*)(\d{16,})/g, '$1"$2"')) : null;
  } catch {
    /* not JSON: handled below */
  }
  if (!res.ok || (body && typeof body === 'object' && 'error' in body && res.status >= 400)) {
    const { message, code } = errorMessage(body);
    const reauth = res.status === 401 || (code !== null && META_DEAD_TOKEN.has(code));
    throw new NetworkError(message ? `${label}: ${message}` : `${label} answered ${res.status}.`, reauth);
  }
  if (body === null && raw) throw new NetworkError(`${label} sent an answer we could not read.`);
  return body as T;
}

/** A container the network reported as failed: no point polling it again. */
class ContainerFailed extends NetworkError {}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Wait for a media container a network builds in the background (Instagram, Threads)
 * to be ready, as luster's waitForMediaContainer does: poll with growing gaps until
 * it reports ready, fails, or the budget runs out.
 */
export async function waitUntilReady(
  read: () => Promise<{ status: string | null; detail?: string | null }>,
  opts: { label: string; budgetMs: number; ready: string[]; failed: string[] },
): Promise<void> {
  const deadline = Date.now() + opts.budgetMs;
  let gap = 1000;
  let last: string | null = null;
  for (;;) {
    try {
      const { status, detail } = await read();
      last = status;
      if (status && opts.ready.includes(status)) return;
      if (status && opts.failed.includes(status)) {
        throw new ContainerFailed(`${opts.label} could not be processed${detail ? `: ${detail}` : ` (${status})`}.`);
      }
    } catch (err) {
      // A container can be unreadable for a moment after it is made: keep polling.
      if (err instanceof ContainerFailed) throw err;
    }
    const left = deadline - Date.now();
    if (left <= 0) break;
    await sleep(Math.min(gap, left));
    gap = Math.min(gap * 2, 5000);
  }
  // Never read a status at all: publish anyway rather than fail a post that would likely go out.
  if (last === null) return;
  throw new NetworkError(`${opts.label} was still being processed after ${Math.round(opts.budgetMs / 1000)} seconds, so it was not published. Please try again.`);
}
