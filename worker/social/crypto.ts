// Social tokens are stored encrypted with AES-GCM under TOKEN_KEY, so a copy of the
// database alone can't post as anyone. Stored as: v1.<iv base64url>.<ciphertext base64url>

import { HttpError } from '../http';

/** Offline mode only: the stand-in tokens are not secret, so a fixed key is fine there. */
const FAKE_MODE_KEY = 'cHJvbW90aW9uLWtpdC1mYWtlLXNvY2lhbC1rZXktMDA=';

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function fromB64(text: string): Uint8Array<ArrayBuffer> {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function key(env: Pick<Env, 'TOKEN_KEY' | 'FAKE_SOCIAL'>): Promise<CryptoKey> {
  const secret = env.TOKEN_KEY || (env.FAKE_SOCIAL === 'true' ? FAKE_MODE_KEY : '');
  if (!secret) throw new HttpError(500, 'TOKEN_KEY is not set. Add 32 random bytes in base64 (openssl rand -base64 32) to .dev.vars, or as a Worker secret.');
  const raw = fromB64(secret);
  if (raw.length !== 32) throw new HttpError(500, 'TOKEN_KEY must be 32 bytes, in base64 (openssl rand -base64 32).');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function seal(env: Pick<Env, 'TOKEN_KEY' | 'FAKE_SOCIAL'>, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(value));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env), data));
  return `v1.${b64url(iv)}.${b64url(sealed)}`;
}

export async function unseal<T>(env: Pick<Env, 'TOKEN_KEY' | 'FAKE_SOCIAL'>, stored: string): Promise<T> {
  const [version, iv, sealed] = stored.split('.');
  if (version !== 'v1' || !iv || !sealed) throw new Error('Unknown token format.');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) }, await key(env), fromB64(sealed));
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}
