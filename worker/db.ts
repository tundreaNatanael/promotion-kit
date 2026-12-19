// D1 queries shared by the API and the generation Workflow.

import { orderNetworks, pickCaptions, pickMedias, type CampaignPost, type MediaType } from './posts';
import type { ApprovedStat, Audience, Campaign, DraftItem, FormatKey, ItemBody, ItemFlag, KitStatus, Section } from './types';
import { SECTIONS, STATISTICS_ENABLED } from './types';

export const now = () => new Date().toISOString();

export interface StatRow extends ApprovedStat {
  campaign_id: number;
  approved_by: string | null;
  approved_at: string | null;
}

export interface KitRow {
  id: number;
  campaign_id: number;
  audience: Audience;
  status: KitStatus;
  share_code: string;
  generation_status: 'idle' | 'running' | 'done' | 'failed';
  generation_error: string | null;
  workflow_id: string | null;
  generated_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
}

interface ItemRow {
  id: number;
  kit_id: number;
  section: Section;
  format: FormatKey;
  position: number;
  body: string;
  stat_ids: string;
  image_url: string | null;
  flag: ItemFlag | null;
  flag_detail: string | null;
  edited_at: string | null;
}

export interface Variant {
  id: number;
  text: string;
  position: number;
}

export interface Item {
  id: number;
  kit_id: number;
  section: Section;
  format: FormatKey;
  position: number;
  body: ItemBody;
  stat_ids: number[];
  image_url: string | null;
  flag: ItemFlag | null;
  flag_detail: string | null;
  edited_at: string | null;
  variants: Variant[];
}

export async function getCampaign(db: D1Database, id: number): Promise<Campaign | null> {
  return db.prepare('SELECT id, name, message, landing_url, starts_on, ends_on FROM campaigns WHERE id = ?').bind(id).first<Campaign>();
}

export async function listStats(db: D1Database, campaignId: number): Promise<StatRow[]> {
  const r = await db.prepare('SELECT * FROM stats WHERE campaign_id = ? ORDER BY id').bind(campaignId).all<StatRow>();
  return r.results;
}

/** Approved statistics only: the ones Claude may use and the guardrail accepts. */
export async function approvedStats(db: D1Database, campaignId: number): Promise<ApprovedStat[]> {
  if (!STATISTICS_ENABLED) return [];
  const r = await db
    .prepare('SELECT id, claim, value, source_title, source_url FROM stats WHERE campaign_id = ? AND approved_at IS NOT NULL ORDER BY id')
    .bind(campaignId)
    .all<ApprovedStat>();
  return r.results;
}

export async function getKit(db: D1Database, id: number): Promise<KitRow | null> {
  return db.prepare('SELECT * FROM kits WHERE id = ?').bind(id).first<KitRow>();
}

export async function getKitByCode(db: D1Database, code: string): Promise<KitRow | null> {
  return db.prepare('SELECT * FROM kits WHERE share_code = ?').bind(code).first<KitRow>();
}

export async function kitForCampaign(db: D1Database, campaignId: number, audience: Audience = 'general'): Promise<KitRow | null> {
  return db.prepare('SELECT * FROM kits WHERE campaign_id = ? AND audience = ?').bind(campaignId, audience).first<KitRow>();
}

function toItem(row: ItemRow, variants: Variant[]): Item {
  return { ...row, body: JSON.parse(row.body) as ItemBody, stat_ids: JSON.parse(row.stat_ids) as number[], variants };
}

export async function kitItems(db: D1Database, kitId: number): Promise<Item[]> {
  const [items, variants] = await db.batch([
    db.prepare('SELECT * FROM kit_items WHERE kit_id = ? ORDER BY position, id').bind(kitId),
    db
      .prepare(
        `SELECT v.id, v.kit_item_id, v.text, v.position FROM caption_variants v
         JOIN kit_items i ON i.id = v.kit_item_id WHERE i.kit_id = ? ORDER BY v.position`,
      )
      .bind(kitId),
  ]);
  const byItem = new Map<number, Variant[]>();
  for (const v of variants.results as (Variant & { kit_item_id: number })[]) {
    const list = byItem.get(v.kit_item_id) ?? [];
    list.push({ id: v.id, text: v.text, position: v.position });
    byItem.set(v.kit_item_id, list);
  }
  const rows = (items.results as ItemRow[])
    // Stat cards made before statistics were switched off stay out of sight.
    .filter((r) => STATISTICS_ENABLED || r.format !== 'stat_card')
    .map((r) => toItem(r, byItem.get(r.id) ?? []));
  return rows.sort((a, b) => SECTIONS.indexOf(a.section) - SECTIONS.indexOf(b.section) || a.position - b.position || a.id - b.id);
}

export async function getItem(db: D1Database, id: number): Promise<Item | null> {
  const row = await db.prepare('SELECT * FROM kit_items WHERE id = ?').bind(id).first<ItemRow>();
  if (!row) return null;
  const v = await db.prepare('SELECT id, text, position FROM caption_variants WHERE kit_item_id = ? ORDER BY position').bind(id).all<Variant>();
  return toItem(row, v.results);
}

/**
 * Replace a kit's items for one format, in one transaction. Deleting first makes
 * a retried Workflow step safe to run again.
 */
export async function saveFormatItems(db: D1Database, kitId: number, format: FormatKey, items: DraftItem[]): Promise<void> {
  const stmts: D1PreparedStatement[] = [db.prepare('DELETE FROM kit_items WHERE kit_id = ? AND format = ?').bind(kitId, format)];
  for (const item of items) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO kit_items (kit_id, section, format, position, body, stat_ids, flag, flag_detail)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(kitId, item.section, item.format, item.position, JSON.stringify(item.body), JSON.stringify(item.statIds), item.flag, item.flagDetail),
    );
    if (item.variants.length) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO caption_variants (kit_item_id, text, position)
             SELECT (SELECT id FROM kit_items WHERE kit_id = ?1 AND format = ?2 AND position = ?3), j.value, j.key
             FROM json_each(?4) AS j`,
          )
          .bind(kitId, item.format, item.position, JSON.stringify(item.variants)),
      );
    }
  }
  await db.batch(stmts);
}

// --- Posts from the post builder ---------------------------------------------

interface PostRow {
  id: number;
  campaign_id: number;
  position: number;
  networks: string;
  per_network: number;
  caption: string;
  captions: string;
  media_url: string | null;
  media_type: MediaType | null;
  medias: string;
  link_url: string | null;
  link_title: string | null;
  link_description: string | null;
  link_image: string | null;
  link_site: string | null;
  updated_at: string;
}

function toPost(row: PostRow): CampaignPost {
  return {
    id: row.id,
    campaign_id: row.campaign_id,
    position: row.position,
    networks: orderNetworks(JSON.parse(row.networks) as string[]),
    per_network: row.per_network === 1,
    caption: row.caption,
    captions: pickCaptions(JSON.parse(row.captions)),
    media: row.media_url && row.media_type ? { url: row.media_url, type: row.media_type } : null,
    medias: pickMedias(JSON.parse(row.medias)),
    link: row.link_url
      ? { url: row.link_url, title: row.link_title, description: row.link_description, image: row.link_image, site: row.link_site }
      : null,
    updated_at: row.updated_at,
  };
}

export async function listPosts(db: D1Database, campaignId: number): Promise<CampaignPost[]> {
  const r = await db.prepare('SELECT * FROM campaign_posts WHERE campaign_id = ? ORDER BY position, id').bind(campaignId).all<PostRow>();
  return r.results.map(toPost);
}

export async function getPost(db: D1Database, id: number): Promise<CampaignPost | null> {
  const row = await db.prepare('SELECT * FROM campaign_posts WHERE id = ?').bind(id).first<PostRow>();
  return row ? toPost(row) : null;
}

/** Random, unguessable code for /k/:code (about 71 bits). */
export function newShareCode(length = 12): string {
  const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const out: string[] = [];
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      // Rejection sampling keeps every character equally likely.
      if (b < Math.floor(256 / alphabet.length) * alphabet.length && out.length < length) out.push(alphabet[b % alphabet.length]);
    }
  }
  return out.join('');
}

/** The campaign link with UTM tags for one audience. */
export function campaignLink(campaign: Pick<Campaign, 'name' | 'landing_url'>, audience: Audience): string | null {
  if (!campaign.landing_url) return null;
  try {
    const url = new URL(campaign.landing_url);
    const slug =
      campaign.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'campaign';
    url.searchParams.set('utm_source', 'promotion-kit');
    url.searchParams.set('utm_medium', 'supporter-kit');
    url.searchParams.set('utm_campaign', slug);
    url.searchParams.set('utm_content', audience);
    return url.toString();
  } catch {
    return campaign.landing_url;
  }
}
