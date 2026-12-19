// Sessions: a random token in an HttpOnly cookie; only its SHA-256 is stored.
// Admins and members have separate cookies and tables, so one never stands in for the other.

const ADMIN_COOKIE = 'pk_session';
const ADMIN_DAYS = 14;
const MEMBER_COOKIE = 'pk_member';
const MEMBER_DAYS = 30;

export interface Admin {
  id: number;
  email: string;
  name: string | null;
}

export interface Member {
  id: number;
  email: string;
  name: string;
  last_seen_at: string | null;
}

export function randomToken(bytes = 32): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...raw)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=') || null;
  }
  return null;
}

function cookie(name: string, value: string, maxAgeSeconds: number, request: Request): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

// --- Admins ---------------------------------------------------------------------

/** Create a session and return the Set-Cookie header value. */
export async function startSession(db: D1Database, adminId: number, request: Request): Promise<string> {
  const token = randomToken();
  const expires = new Date(Date.now() + ADMIN_DAYS * 86400_000).toISOString();
  await db.batch([
    db.prepare("DELETE FROM admin_sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"),
    db.prepare('INSERT INTO admin_sessions (token_hash, admin_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), adminId, expires),
  ]);
  return cookie(ADMIN_COOKIE, token, ADMIN_DAYS * 86400, request);
}

export async function currentAdmin(db: D1Database, request: Request): Promise<Admin | null> {
  const token = readCookie(request, ADMIN_COOKIE);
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
  const token = readCookie(request, ADMIN_COOKIE);
  if (token) await db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return cookie(ADMIN_COOKIE, '', 0, request);
}

// --- Members --------------------------------------------------------------------

export async function startMemberSession(db: D1Database, memberId: number, request: Request): Promise<string> {
  const token = randomToken();
  const expires = new Date(Date.now() + MEMBER_DAYS * 86400_000).toISOString();
  await db.batch([
    db.prepare("DELETE FROM member_sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"),
    db.prepare('INSERT INTO member_sessions (token_hash, member_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), memberId, expires),
    db
      .prepare("UPDATE members SET last_login_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
      .bind(memberId),
  ]);
  return cookie(MEMBER_COOKIE, token, MEMBER_DAYS * 86400, request);
}

/** The signed-in member, or null. A member whose access was turned off is signed out. */
export async function currentMember(db: D1Database, request: Request): Promise<Member | null> {
  const token = readCookie(request, MEMBER_COOKIE);
  if (!token) return null;
  return db
    .prepare(
      `SELECT m.id, m.email, m.name, m.last_seen_at FROM member_sessions s JOIN members m ON m.id = s.member_id
       WHERE s.token_hash = ? AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AND m.disabled_at IS NULL`,
    )
    .bind(await sha256(token))
    .first<Member>();
}

export async function endMemberSession(db: D1Database, request: Request): Promise<string> {
  const token = readCookie(request, MEMBER_COOKIE);
  if (token) await db.prepare('DELETE FROM member_sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return cookie(MEMBER_COOKIE, '', 0, request);
}
