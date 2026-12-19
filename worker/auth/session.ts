// Admin sessions: a random token in an HttpOnly cookie; only its SHA-256 is stored.

const COOKIE = 'pk_session';
const SESSION_DAYS = 14;

export interface Admin {
  id: number;
  email: string;
  name: string | null;
}

function randomToken(bytes = 32): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...raw)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function readCookie(request: Request): string | null {
  const header = request.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=') || null;
  }
  return null;
}

function cookie(value: string, maxAgeSeconds: number, request: Request): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

/** Create a session and return the Set-Cookie header value. */
export async function startSession(db: D1Database, adminId: number, request: Request): Promise<string> {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  await db.batch([
    db.prepare("DELETE FROM admin_sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"),
    db.prepare('INSERT INTO admin_sessions (token_hash, admin_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), adminId, expires),
  ]);
  return cookie(token, SESSION_DAYS * 86400, request);
}

export async function currentAdmin(db: D1Database, request: Request): Promise<Admin | null> {
  const token = readCookie(request);
  if (!token) return null;
  return db
    .prepare(
      `SELECT a.id, a.email, a.name FROM admin_sessions s JOIN admin_accounts a ON a.id = s.admin_id
       WHERE s.token_hash = ? AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    )
    .bind(await sha256(token))
    .first<Admin>();
}

/** Delete the session and return a Set-Cookie header value that clears it. */
export async function endSession(db: D1Database, request: Request): Promise<string> {
  const token = readCookie(request);
  if (token) await db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return cookie('', 0, request);
}
