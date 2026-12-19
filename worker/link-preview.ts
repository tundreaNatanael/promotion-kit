// Reads what a web page says about itself (Open Graph, Twitter card and plain
// HTML tags), for the link card in the post builder. Pasting a link into a post
// brings its title, description and picture along, the way the networks do.
//
// The address comes from an admin, but the page behind it is anyone's: only
// public http(s) hosts are fetched, redirects are followed by hand so each hop is
// checked, and both the page and its picture are read up to a fixed size.

import { sniffMedia, MAX_MEDIA_BYTES, type MediaKind } from './posts';

export interface LinkMeta {
  title: string | null;
  description: string | null;
  /** Absolute address of the page's picture, not yet downloaded. */
  imageUrl: string | null;
  site: string | null;
}

const HTML_LIMIT = 512 * 1024;
const TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 4;
const USER_AGENT = 'Mozilla/5.0 (compatible; LinkPreviewBot/1.0)';

/**
 * Parse an address the server may fetch: http or https on its usual port, with a
 * real domain name. Bare host names, local domains and IP addresses are refused,
 * so a link can't point the server at a private network.
 */
export function publicHttpUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== '80' && url.port !== '443') return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host.includes('.')) return null;
  if (host.startsWith('[') || /^[\d.]+$/.test(host)) return null;
  if (/\.(localhost|local|internal|lan|home|corp|intranet)$/.test(host)) return null;
  return url;
}

const hostLabel = (url: URL | string) => new URL(url).hostname.replace(/^www\./, '');

// --- Parsing --------------------------------------------------------------------

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', copy: '©', reg: '®', trade: '™',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[body.toLowerCase()] ?? match;
  });
}

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)) {
    const name = m[1].toLowerCase();
    if (!(name in out)) out[name] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return out;
}

function tidy(text: string | null | undefined, max: number): string | null {
  const clean = decodeEntities(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** Pull the title, description, picture and site name out of a page's HTML. */
export function parseLinkMeta(html: string, pageUrl: string): LinkMeta {
  const meta = new Map<string, string>();
  for (const tag of html.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const attrs = attributes(tag[0]);
    const key = (attrs.property ?? attrs.name ?? attrs.itemprop ?? '').toLowerCase();
    if (key && attrs.content && !meta.has(key)) meta.set(key, attrs.content);
  }
  const pick = (...keys: string[]) => keys.map((k) => meta.get(k)).find((v) => v?.trim()) ?? null;

  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const rawImage = pick('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src', 'image');
  let imageUrl: string | null = null;
  if (rawImage) {
    try {
      imageUrl = publicHttpUrl(new URL(decodeEntities(rawImage).trim(), pageUrl).toString())?.toString() ?? null;
    } catch {
      imageUrl = null;
    }
  }

  return {
    title: tidy(pick('og:title', 'twitter:title') ?? titleTag, 300),
    description: tidy(pick('og:description', 'twitter:description', 'description'), 500),
    imageUrl,
    site: tidy(pick('og:site_name', 'application-name'), 100) ?? hostLabel(pageUrl),
  };
}

// --- Fetching -------------------------------------------------------------------

async function fetchPublic(start: URL, accept: string): Promise<{ res: Response; url: URL } | null> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetch(url.toString(), {
      redirect: 'manual',
      headers: { 'user-agent': USER_AGENT, accept, 'accept-language': 'en' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel();
      let next: URL | null = null;
      try {
        next = location ? publicHttpUrl(new URL(location, url).toString()) : null;
      } catch {
        next = null;
      }
      if (!next) return null;
      url = next;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      return null;
    }
    return { res, url };
  }
  return null;
}

/** Read a response body up to `max` bytes. Past that: the first `max` bytes, or null. */
async function readBody(res: Response, max: number, truncate: boolean): Promise<Uint8Array | null> {
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      if (!truncate) return null;
      break;
    }
  }
  const out = new Uint8Array(Math.min(size, max));
  let offset = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, out.length - offset);
    out.set(part, offset);
    offset += part.byteLength;
    if (offset >= out.length) break;
  }
  return out;
}

function decodeHtml(bytes: Uint8Array, contentType: string): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

/** Fetch a page and read its metadata. A page that can't be read gives only its host name. */
export async function fetchLinkMeta(url: URL): Promise<LinkMeta> {
  const bare: LinkMeta = { title: null, description: null, imageUrl: null, site: hostLabel(url) };
  try {
    const got = await fetchPublic(url, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5');
    if (!got) return bare;
    const contentType = got.res.headers.get('content-type') ?? '';
    if (contentType.startsWith('image/')) {
      // A link straight to a picture: the picture is the preview.
      await got.res.body?.cancel();
      return { ...bare, imageUrl: got.url.toString() };
    }
    if (!/html|xml/i.test(contentType)) {
      await got.res.body?.cancel();
      return bare;
    }
    const bytes = await readBody(got.res, HTML_LIMIT, true);
    return parseLinkMeta(decodeHtml(bytes ?? new Uint8Array(), contentType), got.url.toString());
  } catch {
    return bare;
  }
}

/** Download a page's picture. Null when it is missing, too large or not an image. */
export async function fetchLinkImage(imageUrl: string): Promise<{ bytes: Uint8Array; kind: MediaKind } | null> {
  try {
    const url = publicHttpUrl(imageUrl);
    const got = url ? await fetchPublic(url, 'image/*') : null;
    if (!got) return null;
    const bytes = await readBody(got.res, MAX_MEDIA_BYTES.image, false);
    const kind = bytes ? sniffMedia(bytes) : null;
    return bytes && kind?.type === 'image' ? { bytes, kind } : null;
  } catch {
    return null;
  }
}
