// Worker entry: API under /api, rendered images under /media, everything else is
// the React app from Workers static assets.

import { handleApi } from './api';

export { GenerateKitWorkflow } from './generate/workflow';

async function serveMedia(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  const key = decodeURIComponent(url.pathname.slice('/media/'.length));
  if (!/^kits\/\d+\/[\w-]+\.png$/.test(key)) return new Response('Not found', { status: 404 });
  const object = await env.MEDIA.get(key);
  if (!object) return new Response('Not found', { status: 404 });

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  // Keys change on every render, so a stored image never changes.
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  if (url.searchParams.has('download')) {
    const name = (url.searchParams.get('name') ?? 'image').replace(/[^\w-]+/g, '-').slice(0, 60) || 'image';
    headers.set('content-disposition', `attachment; filename="${name}.png"`);
  }
  return new Response(request.method === 'HEAD' ? null : object.body, { headers });
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return handleApi(request, env, ctx);
    if (url.pathname.startsWith('/media/')) return serveMedia(request, env, url);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
