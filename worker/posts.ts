// Campaign posts: what the post builder edits. A post is offered for one or more
// networks, with one text and one image or video for all of them ("bulk"), or its
// own text and its own image or video per network. It can also carry a link whose
// title, description and picture were read from the linked page.
//
// Pure logic only (no Cloudflare runtime imports): the React app and the unit
// tests load this file too.

export const NETWORKS = ['linkedin', 'facebook', 'x', 'instagram', 'threads'] as const;
export type Network = (typeof NETWORKS)[number];

export interface NetworkSpec {
  label: string;
  /** Longest post text the builder accepts for this network, in characters. */
  limit: number;
  /** A feed post on this network can't be text only. */
  needsMedia: boolean;
}

/** Longest text stored for a post. */
export const POST_TEXT_MAX = 3000;
export const MAX_POSTS = 30;

export const NETWORK_SPEC: Record<Network, NetworkSpec> = {
  linkedin: { label: 'LinkedIn', limit: 3000, needsMedia: false },
  // Facebook itself allows far longer posts; the builder stops at POST_TEXT_MAX.
  facebook: { label: 'Facebook', limit: POST_TEXT_MAX, needsMedia: false },
  x: { label: 'X', limit: 280, needsMedia: false },
  instagram: { label: 'Instagram', limit: 2200, needsMedia: true },
  threads: { label: 'Threads', limit: 500, needsMedia: false },
};

// --- Media ----------------------------------------------------------------------

export type MediaType = 'image' | 'video';

export interface MediaKind {
  type: MediaType;
  contentType: string;
  ext: string;
}

/** The uploads a post accepts, by the content type the browser reports. */
export const MEDIA_KINDS: readonly MediaKind[] = [
  { type: 'image', contentType: 'image/png', ext: 'png' },
  { type: 'image', contentType: 'image/jpeg', ext: 'jpg' },
  { type: 'image', contentType: 'image/webp', ext: 'webp' },
  { type: 'image', contentType: 'image/gif', ext: 'gif' },
  { type: 'video', contentType: 'video/mp4', ext: 'mp4' },
  { type: 'video', contentType: 'video/quicktime', ext: 'mov' },
  { type: 'video', contentType: 'video/webm', ext: 'webm' },
];

/** Upload limits. Cloudflare caps a request body at 100 MB on most plans. */
export const MAX_MEDIA_BYTES: Record<MediaType, number> = {
  image: 5 * 1024 * 1024,
  video: 90 * 1024 * 1024,
};

export const MEDIA_ACCEPT = MEDIA_KINDS.map((k) => k.contentType).join(',');

export function mediaKind(contentType: string): MediaKind | null {
  const type = contentType.split(';')[0].trim().toLowerCase();
  return MEDIA_KINDS.find((k) => k.contentType === type) ?? null;
}

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** Identify a file by its first bytes (16 are enough). The declared type is not trusted. */
export function sniffMedia(bytes: Uint8Array): MediaKind | null {
  const find = (contentType: string) => MEDIA_KINDS.find((k) => k.contentType === contentType) ?? null;
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x89 && ascii(bytes, 1, 4) === 'PNG') return find('image/png');
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return find('image/jpeg');
  if (ascii(bytes, 0, 4) === 'GIF8') return find('image/gif');
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return find('image/webp');
  if (ascii(bytes, 4, 8) === 'ftyp') return find(ascii(bytes, 8, 12) === 'qt  ' ? 'video/quicktime' : 'video/mp4');
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return find('video/webm');
  return null;
}

// --- Posts ----------------------------------------------------------------------

export interface PostMedia {
  url: string;
  type: MediaType;
}

/** A link found in the post text, with what its page says about itself. */
export interface PostLink {
  url: string;
  title: string | null;
  description: string | null;
  /** The page's picture, copied into our own storage. */
  image: string | null;
  site: string | null;
}

/** What an admin edits in a post. */
export interface PostContent {
  networks: Network[];
  /** False: every network gets `caption` and `media` (bulk). True: a network may have its own in `captions` and `medias`. */
  per_network: boolean;
  caption: string;
  captions: Partial<Record<Network, string>>;
  media: PostMedia | null;
  /** A network's own image or video, or null when it posts without one. No key: it uses `media`. */
  medias: Partial<Record<Network, PostMedia | null>>;
  link: PostLink | null;
}

export interface CampaignPost extends PostContent {
  id: number;
  campaign_id: number;
  position: number;
  updated_at: string;
}

/** Keep known networks only, without repeats, in the builder's order. */
export function orderNetworks(list: readonly string[]): Network[] {
  return NETWORKS.filter((n) => list.includes(n));
}

/** Keep the per-network texts of known networks only. */
export function pickCaptions(value: unknown): Partial<Record<Network, string>> {
  const out: Partial<Record<Network, string>> = {};
  if (!value || typeof value !== 'object') return out;
  for (const n of NETWORKS) {
    const text = (value as Record<string, unknown>)[n];
    if (typeof text === 'string') out[n] = text;
  }
  return out;
}

/** Keep the per-network images and videos of known networks only. */
export function pickMedias(value: unknown): Partial<Record<Network, PostMedia | null>> {
  const out: Partial<Record<Network, PostMedia | null>> = {};
  if (!value || typeof value !== 'object') return out;
  for (const n of NETWORKS) {
    const media = (value as Record<string, unknown>)[n];
    if (media === null) out[n] = null;
    else if (media && typeof media === 'object') {
      const { url, type } = media as Record<string, unknown>;
      if (typeof url === 'string' && (type === 'image' || type === 'video')) out[n] = { url, type };
    }
  }
  return out;
}

type PostTexts = Pick<PostContent, 'networks' | 'per_network' | 'caption' | 'captions'>;
type PostMedias = Pick<PostContent, 'per_network' | 'media' | 'medias'>;

/** True when a network has its own image or video choice, instead of the shared one. */
export function hasOwnMedia(post: PostMedias, network: Network): boolean {
  return post.per_network && post.medias[network] !== undefined;
}

/** The uploaded image or video for one network: its own when customised, otherwise the shared one. */
export function mediaFor(post: PostMedias, network: Network): PostMedia | null {
  return hasOwnMedia(post, network) ? (post.medias[network] ?? null) : post.media;
}

/** Every stored file of a post's uploads: the shared one and each network's own. */
export function mediaUrls(post: Pick<PostContent, 'media' | 'medias'>): string[] {
  return [post.media, ...Object.values(post.medias)].flatMap((m) => (m ? [m.url] : []));
}

/** The text for one network: its own when customised, otherwise the shared one. */
export function captionFor(post: Omit<PostTexts, 'networks'>, network: Network): string {
  return post.per_network ? (post.captions[network] ?? post.caption) : post.caption;
}

const URL_SOURCE = String.raw`\bhttps?:\/\/[^\s<>"'\`]+`;

/** Sentence punctuation and unmatched closing brackets are not part of a link. */
function trimUrl(url: string): string {
  let out = url.replace(/[.,;:!?]+$/, '');
  while (/[)\]]$/.test(out)) {
    const [open, close] = out.endsWith(')') ? ['(', ')'] : ['[', ']'];
    if (out.split(open).length > out.split(close).length - 1) break;
    out = out.slice(0, -1).replace(/[.,;:!?]+$/, '');
  }
  return out;
}

/** Every web address in a text, in order. */
export function findUrls(text: string): { url: string; index: number }[] {
  return [...text.matchAll(new RegExp(URL_SOURCE, 'gi'))].map((m) => ({ url: trimUrl(m[0]), index: m.index ?? 0 }));
}

/** The link a post is about: the first web address in its text. */
export function postLinkUrl(post: PostTexts): string | null {
  const texts = post.per_network && post.networks.length ? post.networks.map((n) => captionFor(post, n)) : [post.caption];
  for (const text of texts) {
    const found = findUrls(text)[0];
    if (found) return found.url;
  }
  return null;
}

/**
 * The text without every copy of one web address, for taking a link out of a post and keeping
 * what was written around it. The space before a full stop or comma that now follows the gap
 * goes too, and so do the blank lines the address leaves. A text without the address is returned as it is.
 */
export function removeUrl(text: string, url: string): string {
  let out = '';
  let from = 0;
  let removed = false;
  for (const found of findUrls(text)) {
    if (found.url !== url) continue;
    const end = found.index + found.url.length;
    const before = text.slice(from, found.index);
    out += /^[.,;:!?]/.test(text.slice(end)) ? before.replace(/[ \t]+$/, '') : before;
    from = end;
    removed = true;
  }
  if (!removed) return text;
  out += text.slice(from);
  return out.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

/** X counts every link as this many characters, whatever its real length. */
const X_LINK_LENGTH = 23;

/** Length of a post's text as the network counts it. */
export function countChars(network: Network, text: string): number {
  if (network !== 'x') return text.length;
  return findUrls(text).reduce((length, { url }) => length + X_LINK_LENGTH - url.length, text.length);
}

/** A post's text for one network, as it will be published. */
export interface NetworkText {
  network: Network;
  text: string;
  length: number;
  limit: number;
}

export type PostIssueKind = 'no_network' | 'empty' | 'too_long' | 'needs_media';

/** Something to fix before the post can be published. */
export interface PostIssue {
  kind: PostIssueKind;
  network: Network | null;
  message: string;
}

export interface PostCheck {
  texts: NetworkText[];
  /** Empty when the post is ready to publish. */
  issues: PostIssue[];
}

/** The picture a network shows for the post: its upload, or else the link's picture. */
export function postVisual(post: PostMedias & Pick<PostContent, 'link'>, network: Network): PostMedia | null {
  const media = mediaFor(post, network);
  if (media) return media;
  return post.link?.image ? { url: post.link.image, type: 'image' } : null;
}

/**
 * Build a post's text per network and list what still has to be fixed: no
 * network, nothing to post, text over a network's limit, or no picture where the
 * network needs one.
 */
export function checkPost(post: PostContent): PostCheck {
  const issues: PostIssue[] = [];
  const texts: NetworkText[] = post.networks.map((network) => {
    const text = captionFor(post, network).trim();
    return { network, text, length: countChars(network, text), limit: NETWORK_SPEC[network].limit };
  });

  if (!post.networks.length) issues.push({ kind: 'no_network', network: null, message: 'Pick at least one network.' });

  // An image or a video can be posted without any text.
  const empty = texts.filter((t) => !t.text && !mediaFor(post, t.network));
  if (empty.length && (!post.per_network || empty.length === texts.length)) {
    issues.push({ kind: 'empty', network: null, message: 'Write the post text, or add an image or a video.' });
  } else {
    for (const t of empty) issues.push({ kind: 'empty', network: t.network, message: `Write the text for ${NETWORK_SPEC[t.network].label}.` });
  }

  for (const t of texts) {
    if (t.length > t.limit) {
      issues.push({
        kind: 'too_long',
        network: t.network,
        message: `Too long for ${NETWORK_SPEC[t.network].label}: ${t.length.toLocaleString('en')} of ${t.limit.toLocaleString('en')} characters.`,
      });
    }
  }

  for (const network of post.networks) {
    if (NETWORK_SPEC[network].needsMedia && !postVisual(post, network)) {
      issues.push({ kind: 'needs_media', network, message: `${NETWORK_SPEC[network].label} posts need an image or a video.` });
    }
  }

  return { texts, issues };
}
