// Render an item's image (stat card or story), store it in R2 and save its URL.

import { approvedStats, campaignLink, getCampaign, getItem, getKit, now } from '../db';
import { STATISTICS_ENABLED, type StatCardBody, type StoryBody } from '../types';
import { svgToPng } from './render';
import { statCardSvg, storySvg } from './templates';

export const IMAGE_FORMATS = new Set(['stat_card', 'story']);

function randomSuffix(): string {
  return [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Builds the item's SVG. Returns null when the item has no image. */
export async function itemSvg(env: Env, itemId: number): Promise<{ svg: string; kitId: number } | null> {
  const item = await getItem(env.DB, itemId);
  if (!item || !IMAGE_FORMATS.has(item.format)) return null;
  const kit = await getKit(env.DB, item.kit_id);
  if (!kit) return null;
  const [campaign, stats] = await Promise.all([getCampaign(env.DB, kit.campaign_id), approvedStats(env.DB, kit.campaign_id)]);
  if (!campaign) return null;

  if (item.format === 'stat_card') {
    const body = item.body as StatCardBody;
    const stat = stats.find((s) => s.id === body.stat_id);
    if (!stat) throw new Error(`Stat card ${itemId} refers to a statistic that is not approved.`);
    return { svg: statCardSvg({ headline: body.headline, stat }), kitId: kit.id };
  }

  const body = item.body as StoryBody;
  // With statistics switched off, a story made earlier is drawn without its figure.
  const statId = STATISTICS_ENABLED ? body.stat_id : null;
  const stat = statId === null ? null : (stats.find((s) => s.id === statId) ?? null);
  if (statId !== null && !stat) throw new Error(`Story ${itemId} refers to a statistic that is not approved.`);
  const link = campaignLink(campaign, kit.audience);
  let linkLabel: string | null = null;
  if (link) {
    const u = new URL(link);
    linkLabel = `${u.hostname.replace(/^www\./, '')}${u.pathname === '/' ? '' : u.pathname}`;
  }
  return { svg: storySvg({ hook: body.hook, body: body.body, callToAction: body.call_to_action, stat, linkLabel }), kitId: kit.id };
}

/** Render to PNG, upload to R2, point the item at it and remove the old file. */
export async function renderItemImage(env: Env, itemId: number): Promise<string | null> {
  const built = await itemSvg(env, itemId);
  if (!built) return null;
  const png = await svgToPng(built.svg);
  const key = `kits/${built.kitId}/${itemId}-${randomSuffix()}.png`;
  await env.MEDIA.put(key, png, { httpMetadata: { contentType: 'image/png' } });

  const previous = await env.DB.prepare('SELECT image_url FROM kit_items WHERE id = ?').bind(itemId).first<{ image_url: string | null }>();
  const url = `/media/${key}`;
  await env.DB.prepare('UPDATE kit_items SET image_url = ?, updated_at = ? WHERE id = ?').bind(url, now(), itemId).run();
  if (previous?.image_url?.startsWith('/media/')) await env.MEDIA.delete(previous.image_url.slice('/media/'.length));
  return url;
}

/** Delete every stored image of a kit (before regenerating it). */
export async function deleteKitImages(env: Env, kitId: number): Promise<void> {
  let cursor: string | undefined;
  do {
    const page = await env.MEDIA.list({ prefix: `kits/${kitId}/`, cursor });
    if (page.objects.length) await env.MEDIA.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}
