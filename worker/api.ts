// The JSON API: admin studio endpoints (login required) and the public kit endpoint.

import { z } from 'zod';
import { verifyPassword } from './auth/password';
import { currentAdmin, currentMember, endSession, startSession } from './auth/session';
import {
  approvedStats,
  campaignLink,
  getCampaign,
  getItem,
  getKit,
  getKitByCode,
  getPost,
  kitForCampaign,
  kitItems,
  listPosts,
  listStats,
  newShareCode,
  now,
  type Item,
  type KitRow,
} from './db';
import { itemTexts } from './generate/formats';
import { checkTexts, finalizeText, statsQuoted } from './generate/guardrail';
import { startGeneration } from './generate/workflow';
import { HttpError, intParam, json, parseWith, readJson, Router, type RouteContext } from './http';
import { addMemberRoutes } from './members-api';
import { addPeopleRoutes } from './people-api';
import { deleteKitImages, IMAGE_FORMATS, renderItemImage } from './images/item-image';
import { copyMedia, deleteMedia, storeBytes, storeUpload } from './images/post-media';
import { fetchLinkImage, fetchLinkMeta, publicHttpUrl } from './link-preview';
import {
  checkPost,
  MAX_POSTS,
  mediaUrls,
  NETWORKS,
  orderNetworks,
  pickCaptions,
  POST_TEXT_MAX,
  postVisual,
  type CampaignPost,
  type Network,
  type PostMedia,
} from './posts';
import { SECTIONS, STATISTICS_ENABLED, type FormatKey, type ItemBody, type ItemFlag } from './types';

const httpUrl = z
  .string()
  .trim()
  .max(2000)
  .nullish()
  .transform((v) => v || null)
  .refine((v) => v === null || /^https?:\/\/[^\s]+$/i.test(v), 'Must be a web address starting with http:// or https://');

const date = z
  .string()
  .trim()
  .nullish()
  .transform((v) => v || null)
  .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Use the format YYYY-MM-DD');

const campaignInput = z.object({
  name: z.string().trim().min(1, 'Give the campaign a name').max(200),
  message: z.string().trim().min(1, 'Write the campaign message').max(4000),
  landing_url: httpUrl,
  starts_on: date,
  ends_on: date,
});

const statInput = z.object({
  claim: z.string().trim().min(1, 'Write the claim').max(1000),
  value: z.string().trim().min(1, 'Give the headline figure').max(60),
  source_title: z.string().trim().min(1, 'Name the source').max(300),
  source_url: httpUrl,
  approved: z.boolean(),
});

const text = (max: number) => z.string().max(max);
const itemInputs = {
  talking_points: z.object({ points: z.array(text(500)).length(3) }),
  social_post: z.object({ variants: z.array(text(3000)).min(1).max(10), hashtags: z.array(text(80)).max(5) }),
  stat_card: z.object({ headline: text(200), caption: text(3000) }),
  story: z.object({ stat_id: z.number().int().nullable(), hook: text(200), body: text(800), call_to_action: text(120) }),
  email_blurb: z.object({ subject: text(300), body: text(6000) }),
} satisfies Record<FormatKey, z.ZodType>;

const postInput = z.object({
  networks: z.array(z.enum(NETWORKS)).max(NETWORKS.length),
  per_network: z.boolean(),
  caption: text(POST_TEXT_MAX),
  captions: z.record(z.string(), text(POST_TEXT_MAX)),
});

const requireAdmin = (c: RouteContext) => {
  if (!c.admin) throw new HttpError(401, 'Please log in.');
  return c.admin;
};

async function loadKit(c: RouteContext, id: number): Promise<KitRow> {
  const kit = await getKit(c.env.DB, id);
  if (!kit) throw new HttpError(404, 'Kit not found.');
  return kit;
}

const requireStatistics = () => {
  if (!STATISTICS_ENABLED) throw new HttpError(404, 'Statistics are switched off.');
};

async function loadPost(c: RouteContext, id: number): Promise<CampaignPost> {
  const post = await getPost(c.env.DB, id);
  if (!post) throw new HttpError(404, 'Post not found.');
  return post;
}

/** `?network=x` on a media request: that network's own image or video. Without it, the one every network shares. */
function mediaNetwork(c: RouteContext): Network | null {
  const value = c.url.searchParams.get('network');
  if (value === null) return null;
  const network = NETWORKS.find((n) => n === value);
  if (!network) throw new HttpError(400, 'Unknown network.');
  return network;
}

/** Posts are published with the kit, so they follow its rule: a live kit can't be edited. */
async function requireEditablePosts(c: RouteContext, campaignId: number): Promise<void> {
  const kit = await kitForCampaign(c.env.DB, campaignId);
  if (kit?.status === 'live') throw new HttpError(409, 'This kit is live. Unpublish it before changing its posts.');
}

/** How many posts a campaign has, and how many still have something to fix. */
async function postsSummary(db: D1Database, campaignId: number): Promise<{ total: number; unfinished: number }> {
  const posts = await listPosts(db, campaignId);
  return { total: posts.length, unfinished: posts.filter((p) => checkPost(p).issues.length).length };
}

/** Generation that has been "running" this long is treated as stuck. */
const STALE_GENERATION_MS = 15 * 60 * 1000;

async function kitView(c: RouteContext, kit: KitRow) {
  const items = await kitItems(c.env.DB, kit.id);
  return {
    kit,
    sections: SECTIONS.map((section) => ({ section, items: items.filter((i) => i.section === section) })),
    flagged: items.filter((i) => i.flag).length,
    total: items.length,
    posts: await postsSummary(c.env.DB, kit.campaign_id),
  };
}

export const router = new Router()
  // --- Auth -------------------------------------------------------------------
  .add(
    'POST',
    '/api/auth/login',
    async (c) => {
      const input = await readJson(c.request, parseWith(z.object({ email: z.string().trim().min(1), password: z.string().min(1) })));
      const account = await c.env.DB.prepare('SELECT id, email, name, password_hash FROM admin_accounts WHERE email = ?')
        .bind(input.email)
        .first<{ id: number; email: string; name: string | null; password_hash: string }>();
      if (!account || !(await verifyPassword(input.password, account.password_hash))) {
        throw new HttpError(401, 'That email and password do not match an admin account.');
      }
      const cookie = await startSession(c.env.DB, account.id, c.request);
      return json({ admin: { id: account.id, email: account.email, name: account.name } }, 200, { 'set-cookie': cookie });
    },
    { auth: false },
  )
  .add('POST', '/api/auth/logout', async (c) => json({ ok: true }, 200, { 'set-cookie': await endSession(c.env.DB, c.request) }), {
    auth: false,
  })
  .add('GET', '/api/auth/me', async (c) => json({ admin: c.admin }), { auth: false })

  // --- Campaigns --------------------------------------------------------------
  .add('GET', '/api/campaigns', async (c) => {
    const r = await c.env.DB.prepare(
      `SELECT c.id, c.name, c.starts_on, c.ends_on, c.updated_at,
              k.id AS kit_id, k.status AS kit_status, k.generation_status, k.share_code,
              (SELECT count(*) FROM stats s WHERE s.campaign_id = c.id AND s.approved_at IS NOT NULL) AS approved_stats
       FROM campaigns c LEFT JOIN kits k ON k.campaign_id = c.id AND k.audience = 'general'
       ORDER BY c.updated_at DESC`,
    ).all();
    return json({ campaigns: r.results });
  })
  .add('POST', '/api/campaigns', async (c) => {
    const input = await readJson(c.request, parseWith(campaignInput));
    const row = await c.env.DB.prepare(
      'INSERT INTO campaigns (name, message, landing_url, starts_on, ends_on) VALUES (?, ?, ?, ?, ?) RETURNING id',
    )
      .bind(input.name, input.message, input.landing_url, input.starts_on, input.ends_on)
      .first<{ id: number }>();
    return json({ id: row!.id }, 201);
  })
  .add('GET', '/api/campaigns/:id', async (c) => {
    const id = intParam(c.params.id, 'campaign');
    const campaign = await getCampaign(c.env.DB, id);
    if (!campaign) throw new HttpError(404, 'Campaign not found.');
    const [stats, kit, posts] = await Promise.all([
      STATISTICS_ENABLED ? listStats(c.env.DB, id) : [],
      kitForCampaign(c.env.DB, id),
      postsSummary(c.env.DB, id),
    ]);
    return json({ campaign, stats, kit, posts, link: campaignLink(campaign, 'general') });
  })
  .add('PUT', '/api/campaigns/:id', async (c) => {
    const id = intParam(c.params.id, 'campaign');
    const input = await readJson(c.request, parseWith(campaignInput));
    const r = await c.env.DB.prepare(
      'UPDATE campaigns SET name = ?, message = ?, landing_url = ?, starts_on = ?, ends_on = ?, updated_at = ? WHERE id = ?',
    )
      .bind(input.name, input.message, input.landing_url, input.starts_on, input.ends_on, now(), id)
      .run();
    if (!r.meta.changes) throw new HttpError(404, 'Campaign not found.');
    return json({ ok: true });
  })

  // --- Statistics -------------------------------------------------------------
  .add('POST', '/api/campaigns/:id/stats', async (c) => {
    requireStatistics();
    const admin = requireAdmin(c);
    const campaignId = intParam(c.params.id, 'campaign');
    if (!(await getCampaign(c.env.DB, campaignId))) throw new HttpError(404, 'Campaign not found.');
    const s = await readJson(c.request, parseWith(statInput));
    const row = await c.env.DB.prepare(
      `INSERT INTO stats (campaign_id, claim, value, source_title, source_url, approved_by, approved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
      .bind(campaignId, s.claim, s.value, s.source_title, s.source_url, s.approved ? admin.email : null, s.approved ? now() : null)
      .first<{ id: number }>();
    return json({ id: row!.id }, 201);
  })
  .add('PUT', '/api/stats/:id', async (c) => {
    requireStatistics();
    const admin = requireAdmin(c);
    const id = intParam(c.params.id, 'statistic');
    const s = await readJson(c.request, parseWith(statInput));
    const current = await c.env.DB.prepare('SELECT * FROM stats WHERE id = ?').bind(id).first<{
      claim: string;
      value: string;
      source_title: string;
      source_url: string | null;
      approved_at: string | null;
      approved_by: string | null;
    }>();
    if (!current) throw new HttpError(404, 'Statistic not found.');
    const textChanged =
      current.claim !== s.claim || current.value !== s.value || current.source_title !== s.source_title || current.source_url !== s.source_url;
    // Approving (or changing the text of an approved stat) records who approved it, and when.
    const keep = s.approved && current.approved_at && !textChanged;
    const approvedBy = s.approved ? (keep ? current.approved_by : admin.email) : null;
    const approvedAt = s.approved ? (keep ? current.approved_at : now()) : null;
    await c.env.DB.prepare(
      'UPDATE stats SET claim = ?, value = ?, source_title = ?, source_url = ?, approved_by = ?, approved_at = ? WHERE id = ?',
    )
      .bind(s.claim, s.value, s.source_title, s.source_url, approvedBy, approvedAt, id)
      .run();
    return json({ ok: true });
  })
  .add('DELETE', '/api/stats/:id', async (c) => {
    requireStatistics();
    const id = intParam(c.params.id, 'statistic');
    await c.env.DB.prepare('DELETE FROM stats WHERE id = ?').bind(id).run();
    return json({ ok: true });
  })

  // --- Generation -------------------------------------------------------------
  .add('POST', '/api/campaigns/:id/generate', async (c) => {
    const campaignId = intParam(c.params.id, 'campaign');
    const campaign = await getCampaign(c.env.DB, campaignId);
    if (!campaign) throw new HttpError(404, 'Campaign not found.');
    if (!c.env.ANTHROPIC_API_KEY && c.env.FAKE_CLAUDE !== 'true') {
      throw new HttpError(400, 'ANTHROPIC_API_KEY is not set. Add it to .dev.vars (locally) or as a Worker secret, then restart.');
    }

    let kit = await kitForCampaign(c.env.DB, campaignId);
    if (kit?.status === 'live') throw new HttpError(409, 'This kit is live. Unpublish it before generating it again.');
    if (kit?.generation_status === 'running' && Date.now() - Date.parse(kit.generated_at ?? '1970-01-01') < STALE_GENERATION_MS) {
      throw new HttpError(409, 'This kit is already being generated.');
    }
    if (!kit) {
      kit = await c.env.DB.prepare('INSERT INTO kits (campaign_id, audience, share_code) VALUES (?, ?, ?) RETURNING *')
        .bind(campaignId, 'general', newShareCode())
        .first<KitRow>();
    }
    const kitId = kit!.id;

    await deleteKitImages(c.env, kitId);
    // generated_at doubles as "started at" while running.
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM kit_items WHERE kit_id = ?').bind(kitId),
      c.env.DB.prepare(
        "UPDATE kits SET status = 'draft', generation_status = 'running', generation_error = NULL, generated_at = ?, updated_at = ? WHERE id = ?",
      ).bind(now(), now(), kitId),
    ]);
    const started = await startGeneration(c.env, c.exec, kitId);
    await c.env.DB.prepare('UPDATE kits SET workflow_id = ? WHERE id = ?').bind(started.id, kitId).run();
    return json({ kit_id: kitId, mode: started.mode }, 202);
  })

  // --- Kits and items ---------------------------------------------------------
  .add('GET', '/api/kits/:id', async (c) => {
    const kit = await loadKit(c, intParam(c.params.id, 'kit'));
    const campaign = await getCampaign(c.env.DB, kit.campaign_id);
    const stats = await approvedStats(c.env.DB, kit.campaign_id);
    return json({ ...(await kitView(c, kit)), campaign, stats });
  })
  .add('PUT', '/api/items/:id', async (c) => {
    const item = await getItem(c.env.DB, intParam(c.params.id, 'item'));
    if (!item) throw new HttpError(404, 'Item not found.');
    const kit = await loadKit(c, item.kit_id);
    if (kit.status === 'live') throw new HttpError(409, 'This kit is live. Unpublish it before editing.');
    if (kit.generation_status === 'running') throw new HttpError(409, 'Wait for generation to finish before editing.');
    const campaign = (await getCampaign(c.env.DB, kit.campaign_id))!;
    const stats = await approvedStats(c.env.DB, kit.campaign_id);
    const link = campaignLink(campaign, kit.audience);
    // Admins may type {{stat:N}} and {{link}} too.
    const fin = (t: string) => finalizeText(t.trim(), stats, link).text;

    let body: ItemBody;
    let variants: string[] = [];
    switch (item.format) {
      case 'talking_points': {
        const i = await readJson(c.request, parseWith(itemInputs.talking_points));
        body = { points: i.points.map(fin) };
        break;
      }
      case 'social_post': {
        const i = await readJson(c.request, parseWith(itemInputs.social_post));
        variants = i.variants.map(fin);
        body = {
          hashtags: i.hashtags
            .map((h) => h.trim().replace(/^#+/, '').replace(/\s+/g, ''))
            .filter(Boolean)
            .map((h) => `#${h}`),
        };
        break;
      }
      case 'stat_card': {
        const i = await readJson(c.request, parseWith(itemInputs.stat_card));
        body = { stat_id: (item.body as { stat_id: number | null }).stat_id, headline: fin(i.headline), caption: fin(i.caption) };
        break;
      }
      case 'story': {
        const i = await readJson(c.request, parseWith(itemInputs.story));
        // A story made before statistics were switched off loses its figure when saved.
        const statId = STATISTICS_ENABLED ? i.stat_id : null;
        if (statId !== null && !stats.some((s) => s.id === statId)) throw new HttpError(400, 'Pick an approved statistic.');
        body = { stat_id: statId, hook: fin(i.hook), body: fin(i.body), call_to_action: fin(i.call_to_action) };
        break;
      }
      case 'email_blurb': {
        const i = await readJson(c.request, parseWith(itemInputs.email_blurb));
        body = { subject: fin(i.subject), body: fin(i.body) };
        break;
      }
    }

    // The guardrail runs on edits too. With statistics switched off there is nothing
    // to check a number against, so what an admin writes or keeps is taken as read.
    const texts = itemTexts(item.format, body, variants);
    const guard = STATISTICS_ENABLED ? checkTexts(texts, stats) : { ok: true, problems: [] };
    const required = item.format === 'social_post' ? [...variants] : item.format === 'story' ? [texts[0], texts[2]] : texts;
    let flag: ItemFlag | null = null;
    let flagDetail: string | null = null;
    if (!guard.ok) {
      flag = 'unapproved_number';
      flagDetail = guard.problems.join('\n');
    } else if (required.some((t) => !t.trim())) {
      flag = 'invalid_output';
      flagDetail = 'Fill in every field before approving.';
    }
    const ownStat = (body as { stat_id?: number | null }).stat_id;
    const statIds = [...new Set([...(typeof ownStat === 'number' ? [ownStat] : []), ...statsQuoted(texts, stats)])];

    const db = c.env.DB;
    await db.batch([
      db
        .prepare('UPDATE kit_items SET body = ?, stat_ids = ?, flag = ?, flag_detail = ?, edited_at = ?, updated_at = ? WHERE id = ?')
        .bind(JSON.stringify(body), JSON.stringify(statIds), flag, flagDetail, now(), now(), item.id),
      db.prepare('DELETE FROM caption_variants WHERE kit_item_id = ?').bind(item.id),
      ...(variants.length
        ? [
            db
              .prepare('INSERT INTO caption_variants (kit_item_id, text, position) SELECT ?, j.value, j.key FROM json_each(?) AS j')
              .bind(item.id, JSON.stringify(variants)),
          ]
        : []),
    ]);

    if (!flag && IMAGE_FORMATS.has(item.format)) {
      try {
        await renderItemImage(c.env, item.id);
      } catch (err) {
        await db
          .prepare("UPDATE kit_items SET flag = 'error', flag_detail = ? WHERE id = ?")
          .bind(`The image could not be rendered: ${err instanceof Error ? err.message : String(err)}`, item.id)
          .run();
      }
    }
    return json({ item: await getItem(db, item.id) });
  })
  .add('DELETE', '/api/items/:id', async (c) => {
    const item = await getItem(c.env.DB, intParam(c.params.id, 'item'));
    if (!item) throw new HttpError(404, 'Item not found.');
    const kit = await loadKit(c, item.kit_id);
    if (kit.status === 'live') throw new HttpError(409, 'This kit is live. Unpublish it before removing items.');
    await c.env.DB.prepare('DELETE FROM kit_items WHERE id = ?').bind(item.id).run();
    if (item.image_url?.startsWith('/media/')) await c.env.MEDIA.delete(item.image_url.slice('/media/'.length));
    return json({ ok: true });
  })
  .add('POST', '/api/kits/:id/approve', async (c) => {
    const admin = requireAdmin(c);
    const kit = await loadKit(c, intParam(c.params.id, 'kit'));
    if (kit.generation_status === 'running') throw new HttpError(409, 'Wait for generation to finish.');
    const items = await kitItems(c.env.DB, kit.id);
    if (!items.length) throw new HttpError(409, 'Generate the kit before approving it.');
    const flagged = items.filter((i) => i.flag);
    if (flagged.length) throw new HttpError(409, `Fix the ${flagged.length} flagged item${flagged.length > 1 ? 's' : ''} before approving.`);
    const noImage = items.filter((i) => IMAGE_FORMATS.has(i.format) && !i.image_url);
    if (noImage.length) throw new HttpError(409, 'Some stat cards or stories have no image yet. Save them to render it.');
    const { unfinished } = await postsSummary(c.env.DB, kit.campaign_id);
    if (unfinished) throw new HttpError(409, `Finish the ${unfinished} post${unfinished > 1 ? 's' : ''} that still need${unfinished > 1 ? '' : 's'} work in the post builder before approving.`);
    // Sprint 1: approving publishes straight away (status 'approved' is kept for a later send step).
    await c.env.DB.prepare("UPDATE kits SET status = 'live', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?")
      .bind(admin.email, now(), now(), kit.id)
      .run();
    return json(await kitView(c, (await getKit(c.env.DB, kit.id))!));
  })
  .add('POST', '/api/kits/:id/unpublish', async (c) => {
    const kit = await loadKit(c, intParam(c.params.id, 'kit'));
    await c.env.DB.prepare("UPDATE kits SET status = 'draft', updated_at = ? WHERE id = ?").bind(now(), kit.id).run();
    return json(await kitView(c, (await getKit(c.env.DB, kit.id))!));
  })

  // --- Post builder -------------------------------------------------------------
  .add('GET', '/api/campaigns/:id/builder', async (c) => {
    const id = intParam(c.params.id, 'campaign');
    const campaign = await getCampaign(c.env.DB, id);
    if (!campaign) throw new HttpError(404, 'Campaign not found.');
    const [posts, kit] = await Promise.all([listPosts(c.env.DB, id), kitForCampaign(c.env.DB, id)]);
    const items = kit ? await kitItems(c.env.DB, kit.id) : [];
    return json({
      campaign,
      link: campaignLink(campaign, 'general'),
      locked: kit?.status === 'live',
      posts,
      // The kit's rendered images, offered as post images.
      kit_images: items.flatMap((i) => {
        if (!i.image_url || i.flag) return [];
        const b = i.body as { headline?: string; hook?: string };
        return [{ item_id: i.id, image_url: i.image_url, label: b.headline ?? b.hook ?? '' }];
      }),
    });
  })
  .add('POST', '/api/campaigns/:id/posts', async (c) => {
    const campaignId = intParam(c.params.id, 'campaign');
    if (!(await getCampaign(c.env.DB, campaignId))) throw new HttpError(404, 'Campaign not found.');
    await requireEditablePosts(c, campaignId);
    const input = await readJson(c.request, parseWith(z.object({ copy_of: z.number().int().positive().optional() })));
    const posts = await listPosts(c.env.DB, campaignId);
    if (posts.length >= MAX_POSTS) throw new HttpError(409, `A campaign can have up to ${MAX_POSTS} posts.`);
    const source = input.copy_of === undefined ? null : posts.find((p) => p.id === input.copy_of);
    if (source === undefined) throw new HttpError(404, 'Post not found.');
    const last = posts.at(-1);

    // A new post starts with the networks of the one before it.
    const row = await c.env.DB.prepare(
      `INSERT INTO campaign_posts (campaign_id, position, networks, per_network, caption, captions, link_url, link_title, link_description, link_site)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
      .bind(
        campaignId,
        (last?.position ?? -1) + 1,
        JSON.stringify(source?.networks ?? last?.networks ?? NETWORKS),
        source?.per_network ? 1 : 0,
        source?.caption ?? '',
        JSON.stringify(source?.captions ?? {}),
        source?.link?.url ?? null,
        source?.link?.title ?? null,
        source?.link?.description ?? null,
        source?.link?.site ?? null,
      )
      .first<{ id: number }>();
    const ref = { id: row!.id, campaign_id: campaignId };

    // A copy gets its own files, so removing one post never breaks the other.
    if (source && (mediaUrls(source).length || source.link?.image)) {
      const copy = async (media: PostMedia | null, tag = ''): Promise<PostMedia | null> => {
        const url = media ? await copyMedia(c.env, media.url, ref, tag) : null;
        return url ? { url, type: media!.type } : null;
      };
      const own = Object.entries(source.medias) as [Network, PostMedia | null][];
      const [media, linkImage, ...copies] = await Promise.all([
        copy(source.media),
        source.link?.image ? copyMedia(c.env, source.link.image, ref, '-link') : null,
        ...own.map(([network, m]) => copy(m, `-${network}`)),
      ]);
      const medias = Object.fromEntries(own.map(([network], i) => [network, copies[i]]));
      await c.env.DB.prepare('UPDATE campaign_posts SET media_url = ?, media_type = ?, medias = ?, link_image = ? WHERE id = ?')
        .bind(media?.url ?? null, media?.type ?? null, JSON.stringify(medias), linkImage, ref.id)
        .run();
    } else if (source && Object.keys(source.medias).length) {
      // Networks set to post without an image keep that choice.
      await c.env.DB.prepare('UPDATE campaign_posts SET medias = ? WHERE id = ?').bind(JSON.stringify(source.medias), ref.id).run();
    }
    return json({ post: await getPost(c.env.DB, ref.id) }, 201);
  })
  .add('PUT', '/api/campaigns/:id/posts/order', async (c) => {
    const campaignId = intParam(c.params.id, 'campaign');
    await requireEditablePosts(c, campaignId);
    const { ids } = await readJson(c.request, parseWith(z.object({ ids: z.array(z.number().int().positive()).max(MAX_POSTS) })));
    const known = new Set((await listPosts(c.env.DB, campaignId)).map((p) => p.id));
    if (ids.length !== known.size || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
      throw new HttpError(409, 'The posts have changed. Reload the builder and try again.');
    }
    if (ids.length) {
      await c.env.DB.batch(ids.map((id, position) => c.env.DB.prepare('UPDATE campaign_posts SET position = ? WHERE id = ?').bind(position, id)));
    }
    return json({ ok: true });
  })
  .add('PUT', '/api/posts/:id', async (c) => {
    const post = await loadPost(c, intParam(c.params.id, 'post'));
    await requireEditablePosts(c, post.campaign_id);
    const input = await readJson(c.request, parseWith(postInput));
    // Editing in bulk leaves no per-network text, image or video behind. Per network,
    // `medias` is left to the media routes: an upload may finish while this request runs.
    const captions = input.per_network ? pickCaptions(input.captions) : {};
    await c.env.DB.prepare(
      `UPDATE campaign_posts SET networks = ?, per_network = ?, caption = ?, captions = ?,${input.per_network ? '' : " medias = '{}',"} updated_at = ? WHERE id = ?`,
    )
      .bind(JSON.stringify(orderNetworks(input.networks)), input.per_network ? 1 : 0, input.caption, JSON.stringify(captions), now(), post.id)
      .run();
    if (!input.per_network) await deleteMedia(c.env, ...Object.values(post.medias).map((m) => m?.url));
    return json({ post: await getPost(c.env.DB, post.id) });
  })
  .add('DELETE', '/api/posts/:id', async (c) => {
    const post = await loadPost(c, intParam(c.params.id, 'post'));
    await requireEditablePosts(c, post.campaign_id);
    await c.env.DB.prepare('DELETE FROM campaign_posts WHERE id = ?').bind(post.id).run();
    await deleteMedia(c.env, ...mediaUrls(post), post.link?.image);
    return json({ ok: true });
  })
  // Image or video. The body is the file itself (its content type says which), or
  // JSON naming one of the kit's rendered images to copy. With ?network=x it becomes
  // that network's own; without, the one every network shares.
  .add('POST', '/api/posts/:id/media', async (c) => {
    const post = await loadPost(c, intParam(c.params.id, 'post'));
    await requireEditablePosts(c, post.campaign_id);
    const network = mediaNetwork(c);
    const tag = network ? `-${network}` : '';
    let media: PostMedia;
    if ((c.request.headers.get('content-type') ?? '').includes('application/json')) {
      const { from_item } = await readJson(c.request, parseWith(z.object({ from_item: z.number().int().positive() })));
      const item = await getItem(c.env.DB, from_item);
      const kit = item ? await getKit(c.env.DB, item.kit_id) : null;
      if (!item?.image_url || kit?.campaign_id !== post.campaign_id) throw new HttpError(400, "Pick an image from this campaign's kit.");
      const url = await copyMedia(c.env, item.image_url, post, tag);
      if (!url) throw new HttpError(404, 'That kit image is no longer there. Reload the builder.');
      media = { url, type: 'image' };
    } else {
      const stored = await storeUpload(c.env, c.request, post, tag);
      media = { url: stored.url, type: stored.kind.type };
    }
    if (network) {
      await c.env.DB.prepare('UPDATE campaign_posts SET medias = ?, updated_at = ? WHERE id = ?')
        .bind(JSON.stringify({ ...post.medias, [network]: media }), now(), post.id)
        .run();
      await deleteMedia(c.env, post.medias[network]?.url);
    } else {
      await c.env.DB.prepare('UPDATE campaign_posts SET media_url = ?, media_type = ?, updated_at = ? WHERE id = ?')
        .bind(media.url, media.type, now(), post.id)
        .run();
      await deleteMedia(c.env, post.media?.url);
    }
    return json({ post: await getPost(c.env.DB, post.id) });
  })
  // Without ?network: remove the shared image or video. With it: that network posts
  // without one, or with &shared=1 goes back to the shared one.
  .add('DELETE', '/api/posts/:id/media', async (c) => {
    const post = await loadPost(c, intParam(c.params.id, 'post'));
    await requireEditablePosts(c, post.campaign_id);
    const network = mediaNetwork(c);
    if (network) {
      const medias = { ...post.medias };
      // "None" is only worth storing when there is a shared file to differ from.
      if (c.url.searchParams.has('shared') || !post.media) delete medias[network];
      else medias[network] = null;
      await c.env.DB.prepare('UPDATE campaign_posts SET medias = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(medias), now(), post.id).run();
      await deleteMedia(c.env, post.medias[network]?.url);
    } else {
      // A network set to "none" now matches the shared (empty) choice, so that note goes too.
      const medias = Object.fromEntries(Object.entries(post.medias).filter(([, m]) => m !== null));
      await c.env.DB.prepare('UPDATE campaign_posts SET media_url = NULL, media_type = NULL, medias = ?, updated_at = ? WHERE id = ?')
        .bind(JSON.stringify(medias), now(), post.id)
        .run();
      await deleteMedia(c.env, post.media?.url);
    }
    return json({ post: await getPost(c.env.DB, post.id) });
  })
  // The link in a post's text: read the page's title, description and picture.
  // A page that can't be read still becomes the post's link, with its host name only.
  .add('POST', '/api/posts/:id/link', async (c) => {
    const post = await loadPost(c, intParam(c.params.id, 'post'));
    await requireEditablePosts(c, post.campaign_id);
    const input = await readJson(c.request, parseWith(z.object({ url: z.string().trim().min(1).max(2000) })));
    const url = publicHttpUrl(input.url);
    if (!url) throw new HttpError(400, 'That link is not a public web address.');
    const meta = await fetchLinkMeta(url);
    const picture = meta.imageUrl ? await fetchLinkImage(meta.imageUrl) : null;
    const image = picture ? await storeBytes(c.env, picture.bytes, picture.kind, post, '-link') : null;
    await c.env.DB.prepare(
      'UPDATE campaign_posts SET link_url = ?, link_title = ?, link_description = ?, link_image = ?, link_site = ?, updated_at = ? WHERE id = ?',
    )
      .bind(input.url, meta.title, meta.description, image, meta.site, now(), post.id)
      .run();
    await deleteMedia(c.env, post.link?.image);
    return json({ post: await getPost(c.env.DB, post.id) });
  })
  .add('DELETE', '/api/posts/:id/link', async (c) => {
    const post = await loadPost(c, intParam(c.params.id, 'post'));
    await requireEditablePosts(c, post.campaign_id);
    await c.env.DB.prepare(
      'UPDATE campaign_posts SET link_url = NULL, link_title = NULL, link_description = NULL, link_image = NULL, link_site = NULL, updated_at = ? WHERE id = ?',
    )
      .bind(now(), post.id)
      .run();
    await deleteMedia(c.env, post.link?.image);
    return json({ post: await getPost(c.env.DB, post.id) });
  })

  // --- Public kit page (no login) ---------------------------------------------
  .add(
    'GET',
    '/api/public/kits/:code',
    async (c) => {
      const kit = await getKitByCode(c.env.DB, c.params.code);
      if (!kit || kit.status !== 'live') throw new HttpError(404, 'This kit is not available.');
      const campaign = (await getCampaign(c.env.DB, kit.campaign_id))!;
      const [items, stats, posts] = await Promise.all([
        kitItems(c.env.DB, kit.id),
        approvedStats(c.env.DB, kit.campaign_id),
        listPosts(c.env.DB, kit.campaign_id),
      ]);
      const statById = new Map(stats.map((s) => [s.id, s]));
      const publicItem = (i: Item) => ({
        id: i.id,
        format: i.format,
        body: i.body,
        variants: i.variants.map((v) => ({ id: v.id, text: v.text })),
        image_url: i.image_url,
        sources: i.stat_ids.flatMap((id) => {
          const s = statById.get(id);
          return s ? [{ title: s.source_title, url: s.source_url }] : [];
        }),
      });
      return json({
        campaign: { name: campaign.name, message: campaign.message, link: campaignLink(campaign, kit.audience) },
        audience: kit.audience,
        sections: SECTIONS.map((section) => ({ section, items: items.filter((i) => i.section === section && !i.flag).map(publicItem) })).filter(
          (s) => s.items.length,
        ),
        // Posts from the builder. Approval needs every post finished; this keeps an unfinished one out regardless.
        posts: posts.flatMap((post) => {
          const check = checkPost(post);
          if (check.issues.length) return [];
          const link = post.link && { url: post.link.url, title: post.link.title, site: post.link.site };
          const networks = check.texts.map((t) => ({ network: t.network, text: t.text, visual: postVisual(post, t.network) }));
          return [{ id: post.id, link, networks }];
        }),
      });
    },
    { auth: false },
  );

addMemberRoutes(router);
addPeopleRoutes(router);

export async function handleApi(request: Request, env: Env, exec: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  try {
    const found = router.match(request.method, url.pathname);
    if (found === null) throw new HttpError(404, 'Not found.');
    if (found === 'method') throw new HttpError(405, 'Method not allowed.');
    const { auth } = found.route;
    // Member routes never act as an admin, and admin routes never as a member.
    const member = auth === 'member' ? await currentMember(env.DB, request) : null;
    if (auth === 'member' && !member) throw new HttpError(401, 'Please sign in.');
    const admin = auth === 'member' ? null : await currentAdmin(env.DB, request);
    if (auth === true && !admin) throw new HttpError(401, 'Please log in.');
    return await found.route.handler({ request, env, exec, url, params: found.params, admin, member });
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error(err);
    return json({ error: 'Something went wrong on the server.' }, 500);
  }
}
