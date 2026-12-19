// Worker entry: API under /api, stored images and videos under /media, everything else is
// the React app from Workers static assets.

import { handleApi } from './api';

export { GenerateKitWorkflow } from './generate/workflow';
export { SharePostWorkflow } from './social/publish';

/** Stored files: the kit's rendered PNGs, and the images and videos of builder posts. */
const MEDIA_KEY = /^(?:kits\/\d+\/[\w-]+\.png|posts\/\d+\/[\w-]+\.(?:png|jpg|webp|gif|mp4|mov|webm))$/;

async function serveMedia(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  const key = decodeURIComponent(url.pathname.slice('/media/'.length));
  if (!MEDIA_KEY.test(key)) return new Response('Not found', { status: 404 });
  // Browsers ask for video in byte ranges (Safari won't play without them).
  const ranged = request.headers.has('range');
  let object: R2ObjectBody | null;
  try {
    object = await env.MEDIA.get(key, ranged ? { range: request.headers } : undefined);
  } catch {
    return new Response('Range not satisfiable', { status: 416 });
  }
  if (!object) return new Response('Not found', { status: 404 });

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  headers.set('accept-ranges', 'bytes');
  headers.set('x-content-type-options', 'nosniff');
  // Keys change on every render or upload, so a stored file never changes.
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  if (url.searchParams.has('download')) {
    const name = (url.searchParams.get('name') ?? 'file').replace(/[^\w-]+/g, '-').slice(0, 60) || 'file';
    headers.set('content-disposition', `attachment; filename="${name}.${key.slice(key.lastIndexOf('.') + 1)}"`);
  }

  let status = 200;
  if (ranged && object.range) {
    // R2 may hand back every key with some undefined (`bytes=0-` has no length), so test the values.
    const r: { offset?: number; length?: number; suffix?: number } = object.range;
    const offset = typeof r.suffix === 'number' ? Math.max(0, object.size - r.suffix) : (r.offset ?? 0);
    const rest = object.size - offset;
    if (rest <= 0) {
      return new Response('Range not satisfiable', { status: 416, headers: { 'content-range': `bytes */${object.size}` } });
    }
    const length = typeof r.suffix === 'number' ? rest : Math.min(r.length ?? rest, rest);
    headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set('content-length', String(length));
    status = 206;
  }
  return new Response(request.method === 'HEAD' ? null : object.body, { status, headers });
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return handleApi(request, env, ctx);
    if (url.pathname.startsWith('/media/')) return serveMedia(request, env, url);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
