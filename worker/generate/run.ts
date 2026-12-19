// Kit generation, step by step. The same function runs inside the Cloudflare
// Workflow (each step durable and retried once) or inline as a fallback, where a
// "step" just calls the function.

import { approvedStats, campaignLink, getCampaign, getKit, now, saveFormatItems } from '../db';
import { IMAGE_FORMATS, renderItemImage } from '../images/item-image';
import type { FormatKey } from '../types';
import { makeClaudeCaller } from './claude';
import { makeFakeCaller } from './fake';
import { FORMATS, type GenerationContext } from './formats';
import { errorItems, generateFormat } from './generator';

export type StepRunner = <T>(name: string, fn: () => Promise<T>) => Promise<T>;

export const inlineStep: StepRunner = (_name, fn) => fn();

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function loadContext(db: D1Database, kitId: number): Promise<GenerationContext> {
  const kit = await getKit(db, kitId);
  if (!kit) throw new Error(`Kit ${kitId} not found`);
  const campaign = await getCampaign(db, kit.campaign_id);
  if (!campaign) throw new Error(`Campaign ${kit.campaign_id} not found`);
  return { campaign, stats: await approvedStats(db, campaign.id), link: campaignLink(campaign, kit.audience) };
}

async function setGeneration(db: D1Database, kitId: number, status: 'done' | 'failed', error: string | null): Promise<void> {
  await db
    .prepare('UPDATE kits SET generation_status = ?, generation_error = ?, generated_at = ?, updated_at = ? WHERE id = ?')
    .bind(status, error, now(), now(), kitId)
    .run();
}

export async function runGeneration(env: Env, kitId: number, step: StepRunner): Promise<void> {
  try {
    const ctx = await step('load campaign', () => loadContext(env.DB, kitId));
    const call = env.FAKE_CLAUDE === 'true' ? makeFakeCaller(ctx) : makeClaudeCaller(env.ANTHROPIC_API_KEY, env.CLAUDE_MODEL);
    const defs = FORMATS.filter((d) => d.applies(ctx));

    // One Claude call (plus at most one regeneration) per format, in parallel.
    const results = await Promise.allSettled(
      defs.map((def) =>
        step(`generate ${def.key}`, async () => {
          const r = await generateFormat(def, ctx, call);
          await saveFormatItems(env.DB, kitId, def.key, r.items);
          return { format: def.key, items: r.items.length, flagged: r.items.filter((i) => i.flag).length, attempts: r.attempts };
        }),
      ),
    );

    // A format whose step still failed after its retry gets empty items flagged
    // 'error', so the admin sees what is missing and can write it by hand.
    const errors: string[] = [];
    for (const [i, result] of results.entries()) {
      if (result.status === 'fulfilled') continue;
      const def = defs[i];
      const msg = message(result.reason);
      errors.push(`${def.label}: ${msg}`);
      await step(`flag ${def.key}`, async () => {
        await saveFormatItems(env.DB, kitId, def.key, errorItems(def, ctx, msg));
        return true;
      });
    }

    // Images for the stat cards and stories that passed the checks.
    const imageItems = await step('list image items', async () => {
      const formats = [...IMAGE_FORMATS] as FormatKey[];
      const r = await env.DB.prepare(
        `SELECT id FROM kit_items WHERE kit_id = ? AND flag IS NULL AND format IN (${formats.map(() => '?').join(',')}) ORDER BY id`,
      )
        .bind(kitId, ...formats)
        .all<{ id: number }>();
      return r.results.map((row) => row.id);
    });
    const renders = await Promise.allSettled(
      imageItems.map((id) => step(`render image ${id}`, async () => (await renderItemImage(env, id)) ?? '')),
    );
    for (const [i, result] of renders.entries()) {
      if (result.status === 'fulfilled') continue;
      const id = imageItems[i];
      await step(`flag image ${id}`, async () => {
        await env.DB.prepare("UPDATE kit_items SET flag = 'error', flag_detail = ? WHERE id = ?")
          .bind(`The image could not be rendered: ${message(result.reason)}. Save the item to try again.`, id)
          .run();
        return true;
      });
    }

    const allFailed = errors.length > 0 && errors.length === defs.length;
    await step('finish', async () => {
      await setGeneration(env.DB, kitId, allFailed ? 'failed' : 'done', errors.length ? errors.join('\n') : null);
      return true;
    });
  } catch (err) {
    console.error('Kit generation failed', err);
    await setGeneration(env.DB, kitId, 'failed', message(err));
  }
}
