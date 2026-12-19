// Files attached to builder posts: an uploaded image or video (one for the post,
// or one per network), a picture copied from the kit, and the picture of a linked page. They live in R2 under
// posts/<campaign>/, apart from the kit's own images, so generating the kit again
// never removes them.

import { HttpError } from '../http';
import { MAX_MEDIA_BYTES, mediaKind, sniffMedia, type MediaKind } from '../posts';

interface PostRef {
  id: number;
  campaign_id: number;
}

const MEDIA_PREFIX = '/media/';

function newKey(post: PostRef, ext: string, tag = ''): string {
  const random = [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `posts/${post.campaign_id}/${post.id}${tag}-${random}.${ext}`;
}

/**
 * Store an upload straight from the request body, without holding it in memory,
 * then read its first bytes back to check the file is what it claims to be.
 */
export async function storeUpload(env: Env, request: Request, post: PostRef, tag = ''): Promise<{ url: string; kind: MediaKind }> {
  const kind = mediaKind(request.headers.get('content-type') ?? '');
  if (!kind) throw new HttpError(415, 'Upload a PNG, JPEG, WebP or GIF image, or an MP4, MOV or WebM video.');
  const length = Number(request.headers.get('content-length'));
  if (!request.body || !Number.isInteger(length) || length <= 0) throw new HttpError(400, 'The upload is empty.');
  const max = MAX_MEDIA_BYTES[kind.type];
  if (length > max) throw new HttpError(413, `That ${kind.type} is too large. The limit is ${Math.round(max / (1024 * 1024))} MB.`);

  const key = newKey(post, kind.ext, tag);
  await env.MEDIA.put(key, request.body, { httpMetadata: { contentType: kind.contentType } });
  const head = await env.MEDIA.get(key, { range: { offset: 0, length: 16 } });
  const actual = head ? sniffMedia(new Uint8Array(await head.arrayBuffer())) : null;
  if (actual?.type !== kind.type) {
    await env.MEDIA.delete(key);
    throw new HttpError(400, `That file is not a valid ${kind.type}.`);
  }
  return { url: `${MEDIA_PREFIX}${key}`, kind };
}

/** Store bytes already in memory (the picture of a linked page). */
export async function storeBytes(env: Env, bytes: Uint8Array, kind: MediaKind, post: PostRef, tag = ''): Promise<string> {
  const key = newKey(post, kind.ext, tag);
  await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: kind.contentType } });
  return `${MEDIA_PREFIX}${key}`;
}

/** Copy a stored file (a kit image, or another post's file) for this post. */
export async function copyMedia(env: Env, sourceUrl: string, post: PostRef, tag = ''): Promise<string | null> {
  if (!sourceUrl.startsWith(MEDIA_PREFIX)) return null;
  const source = await env.MEDIA.get(sourceUrl.slice(MEDIA_PREFIX.length));
  if (!source) return null;
  const key = newKey(post, /\.(\w+)$/.exec(sourceUrl)?.[1] ?? 'png', tag);
  await env.MEDIA.put(key, source.body, { httpMetadata: source.httpMetadata });
  return `${MEDIA_PREFIX}${key}`;
}

/** Delete files that belong to posts. Anything else (a kit image) is left alone. */
export async function deleteMedia(env: Env, ...urls: (string | null | undefined)[]): Promise<void> {
  const keys = urls.flatMap((url) => (url?.startsWith(`${MEDIA_PREFIX}posts/`) ? [url.slice(MEDIA_PREFIX.length)] : []));
  if (keys.length) await env.MEDIA.delete(keys);
}
