// The JSON API: admin studio endpoints (login required) and the public kit endpoint.

import { z } from 'zod';
import { verifyPassword } from './auth/password';
import { currentAdmin, endSession, startSession } from './auth/session';
import {
  approvedStats,
  campaignLink,
  getCampaign,
  getItem,
  getKit,
  getKitByCode,
  kitForCampaign,
  kitItems,
  listStats,
  newShareCode,
  now,
  type Item,
  type KitRow,
} from './db';
import { itemTexts } from './generate/formats';
import { checkTexts, finalizeText, statsQuoted } from './generate/guardrail';
import { startGeneration } from './generate/workflow';
import { HttpError, intParam, json, readJson, Router, type RouteContext } from './http';
import { deleteKitImages, IMAGE_FORMATS, renderItemImage } from './images/item-image';
import { SECTIONS, type FormatKey, type ItemBody, type ItemFlag } from './types';

const parseWith =
  <T>(schema: z.ZodType<T>) =>
  (data: unknown): T => {
    const r = schema.safeParse(data);
    if (!r.success) throw new HttpError(400, z.prettifyError(r.error));
    return r.data;
  };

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

const requireAdmin = (c: RouteContext) => {
  if (!c.admin) throw new HttpError(401, 'Please log in.');
  return c.admin;
};

async function loadKit(c: RouteContext, id: number): Promise<KitRow> {
  const kit = await getKit(c.env.DB, id);
  if (!kit) throw new HttpError(404, 'Kit not found.');
  return kit;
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
    const [stats, kit] = await Promise.all([listStats(c.env.DB, id), kitForCampaign(c.env.DB, id)]);
    return json({ campaign, stats, kit, link: campaignLink(campaign, 'general') });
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
        if (i.stat_id !== null && !stats.some((s) => s.id === i.stat_id)) throw new HttpError(400, 'Pick an approved statistic.');
        body = { stat_id: i.stat_id, hook: fin(i.hook), body: fin(i.body), call_to_action: fin(i.call_to_action) };
        break;
      }
      case 'email_blurb': {
        const i = await readJson(c.request, parseWith(itemInputs.email_blurb));
        body = { subject: fin(i.subject), body: fin(i.body) };
        break;
      }
    }

    // The guardrail runs on edits too.
    const texts = itemTexts(item.format, body, variants);
    const guard = checkTexts(texts, stats);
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

  // --- Public kit page (no login) ---------------------------------------------
  .add(
    'GET',
    '/api/public/kits/:code',
    async (c) => {
      const kit = await getKitByCode(c.env.DB, c.params.code);
      if (!kit || kit.status !== 'live') throw new HttpError(404, 'This kit is not available.');
      const campaign = (await getCampaign(c.env.DB, kit.campaign_id))!;
      const [items, stats] = await Promise.all([kitItems(c.env.DB, kit.id), approvedStats(c.env.DB, kit.campaign_id)]);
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
      });
    },
    { auth: false },
  );

export async function handleApi(request: Request, env: Env, exec: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  try {
    const found = router.match(request.method, url.pathname);
    if (found === null) throw new HttpError(404, 'Not found.');
    if (found === 'method') throw new HttpError(405, 'Method not allowed.');
    const admin = await currentAdmin(env.DB, request);
    if (found.route.auth && !admin) throw new HttpError(401, 'Please log in.');
    return await found.route.handler({ request, env, exec, url, params: found.params, admin });
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error(err);
    return json({ error: 'Something went wrong on the server.' }, 500);
  }
}
