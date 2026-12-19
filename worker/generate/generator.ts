// Generates one format: call Claude, check the stop reason, validate, swap
// placeholders, run the guardrail. A failed attempt is regenerated once; after
// that the items are saved flagged for manual editing.
//
// Claude is reached through a ClaudeCaller so tests can stand in for the API.

import type { z } from 'zod';
import type { DraftItem, FormatKey, ItemFlag } from '../types';
import type { FormatDef, GenerationContext } from './formats';
import { itemTexts } from './formats';
import { checkTexts } from './guardrail';

export type ClaudeOutcome<T> =
  | { kind: 'ok'; data: T }
  | { kind: 'refused'; detail: string }
  | { kind: 'cut_off'; detail: string }
  | { kind: 'invalid'; detail: string };

export interface ClaudeRequest<T> {
  format: FormatKey;
  system: string;
  user: string;
  schema: z.ZodType<T>;
}

export type ClaudeCaller = <T>(req: ClaudeRequest<T>) => Promise<ClaudeOutcome<T>>;

/** How many times one format is attempted before its items are flagged. */
export const MAX_ATTEMPTS = 2;

export function systemPrompt(ctx: GenerationContext): string {
  const { campaign, stats } = ctx;
  const dates = [campaign.starts_on, campaign.ends_on].filter(Boolean).join(' to ');
  const statLines = stats.length
    ? stats.map((s) => `{{stat:${s.id}}} says: "${s.claim.trim()}" (source: ${s.source_title.trim()})`).join('\n')
    : 'There are no approved statistics for this campaign. Do not refer to any figures.';

  return `You write content for a supporter kit for a hospice charity. Supporters copy this content and post or send it from their own phones and accounts, so it must sound like a real person who cares about the hospice, not like an advert.

<campaign>
Name: ${campaign.name}
Message from the hospice: ${campaign.message}${dates ? `\nDates: ${dates}` : ''}
</campaign>

<audience>
General supporters: volunteers, staff, families and friends of the hospice. Write in the language of the campaign message above: if the message is in Romanian, everything you write is in Romanian (every caption, headline, subject, story and hashtag), and never in English. Use warm, plain, everyday words and short sentences, so any supporter could post the text as their own. Avoid jargon, guilt and pressure. Use at most one emoji per piece, and only where it feels natural.
</audience>

<approved_statistics>
${statLines}
</approved_statistics>

Rules for figures. They are strict, because a wrong figure published under the hospice's name does real harm:
- Never write a number yourself: no digits, no number words in any language (such as "seven", "dozens" or "half", or in Romanian "șapte", "zeci" or "jumătate"), no percentages, years or dates.${
    stats.length
      ? `
- The only figures allowed are the approved statistics above, and you include those only by writing their placeholder exactly as shown, for example {{stat:${stats[0].id}}}.
- The server replaces each placeholder with the approved claim word for word, followed by its source in brackets. So treat a placeholder as a complete statement: give it a sentence of its own, ending with a full stop, and write the sentences around it so they read naturally. Do not restate, round or paraphrase a figure anywhere else.`
      : ''
  }
- Do not invent facts about the hospice, its services or its people. Stay with what the campaign message says.

Links:
${ctx.link ? '- To send people to the campaign page, write {{link}}. Do not write any other web address.' : '- The campaign has no web page yet. Do not write {{link}} or any web address.'}

If the campaign text is marked [SAMPLE], it is placeholder text for testing; write the content as normal.`;
}

interface Failure {
  flag: ItemFlag;
  detail: string;
  /** Items from the last attempt, when there were any (guardrail failures). */
  items?: DraftItem[];
}

export interface FormatResult {
  items: DraftItem[];
  attempts: number;
}

/** Run one format through Claude and the guardrail, regenerating once on failure. */
export async function generateFormat<T>(def: FormatDef<T>, ctx: GenerationContext, call: ClaudeCaller): Promise<FormatResult> {
  const system = systemPrompt(ctx);
  let feedback = '';
  let failure: Failure | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const user = def.instructions(ctx) + (feedback ? `\n\nYour previous attempt was rejected. ${feedback}` : '');
    const outcome = await call({ format: def.key, system, user, schema: def.schema });

    if (outcome.kind !== 'ok') {
      const flag: ItemFlag = outcome.kind === 'refused' ? 'refused' : outcome.kind === 'cut_off' ? 'cut_off' : 'invalid_output';
      failure = { flag, detail: outcome.detail };
      feedback = outcome.kind === 'invalid' ? `It did not match the required format: ${outcome.detail}` : '';
      continue;
    }

    const problem = def.validate(outcome.data, ctx);
    if (problem) {
      failure = { flag: 'invalid_output', detail: problem };
      feedback = problem;
      continue;
    }

    const items = def.toItems(outcome.data, ctx);
    const checked = items.map((item) => ({ item, result: checkTexts(itemTexts(item.format, item.body, item.variants), ctx.stats) }));
    const failing = checked.filter((c) => !c.result.ok);
    if (failing.length === 0) return { items, attempts: attempt };

    const problems = failing.flatMap((c) => c.result.problems);
    failure = {
      flag: 'unapproved_number',
      detail: problems.join('\n'),
      items: checked.map(({ item, result }) =>
        result.ok ? item : { ...item, flag: 'unapproved_number', flagDetail: result.problems.join('\n') },
      ),
    };
    feedback = `It contained figures that are not approved statistics: ${problems.join('; ')}. Write no numbers yourself; use only the statistic placeholders.`;
  }

  // Both attempts failed: keep what we have, flagged, so an admin can fix it by hand.
  const f = failure!;
  if (f.items) return { items: f.items, attempts: MAX_ATTEMPTS };
  return {
    items: def.emptyItems(ctx).map((item) => ({ ...item, flag: f.flag, flagDetail: f.detail })),
    attempts: MAX_ATTEMPTS,
  };
}

/** Items saved when a format could not be generated at all (API error). */
export function errorItems<T>(def: FormatDef<T>, ctx: GenerationContext, message: string): DraftItem[] {
  return def.emptyItems(ctx).map((item) => ({ ...item, flag: 'error', flagDetail: message }));
}
