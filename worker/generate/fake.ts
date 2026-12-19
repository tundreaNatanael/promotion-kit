// Offline stand-in for Claude, for local testing without an API key or spend.
// Turned on only by the FAKE_CLAUDE=true variable (e.g. `npm run dev -- --var FAKE_CLAUDE:true`).
// Replies go through the same validation, placeholder swap and guardrail as real ones.
// The first talking-points reply deliberately contains an invented number, so the
// regenerate-once path runs too.

import type { FormatKey } from '../types';
import type { GenerationContext } from './formats';
import type { ClaudeCaller, ClaudeOutcome, ClaudeRequest } from './generator';

export function makeFakeCaller(ctx: GenerationContext): ClaudeCaller {
  const ids = ctx.stats.map((s) => s.id);
  const stat = (i: number) => (ids.length ? `{{stat:${ids[i % ids.length]}}}.` : '');
  const link = ctx.link ? ' {{link}}' : '';
  const calls = new Map<FormatKey, number>();

  const replies: Record<FormatKey, (attempt: number) => unknown> = {
    talking_points: (attempt) => ({
      points: [
        attempt === 1
          ? '[SAMPLE] Offline test text: 9 out of 10 people agree.' // invented on purpose: the guardrail must catch it
          : '[SAMPLE] Offline test text: everyone deserves care in the place they call home.',
        `[SAMPLE] ${stat(0)} Our nurses help make that possible.`.trim(),
        '[SAMPLE] You can help by sharing this kit with the people you know.',
      ],
    }),
    stat_card: () => ({
      cards: ctx.stats.slice(0, 6).map((s) => ({
        stat_id: s.id,
        headline: '[SAMPLE] Why care at home matters',
        caption: `[SAMPLE] Offline test caption. {{stat:${s.id}}}. Please share.${link}`,
      })),
    }),
    social_post: () => ({
      variants: [
        `[SAMPLE] Offline test post A. I support our hospice because care at home changes everything.${link}`,
        `[SAMPLE] Offline test post B. ${stat(0)} That is why I'm sharing this.${link}`,
        `[SAMPLE] Offline test post C. Families deserve support, day and night.${link}`,
        `[SAMPLE] Offline test post D. ${stat(1)} Will you help?${link}`,
        `[SAMPLE] Offline test post E. Small acts of sharing help people find care.${link}`,
      ],
      hashtags: ['CareAtHome', 'SampleHospice'],
    }),
    story: () => ({
      stories: [
        {
          stat_id: ids[0] ?? null,
          hook: '[SAMPLE] Home is where care is',
          body: '[SAMPLE] Offline test story text about care at home.',
          call_to_action: 'Find out how to help',
        },
        {
          stat_id: null,
          hook: '[SAMPLE] You are not alone',
          body: '[SAMPLE] Offline test story text about families and carers.',
          call_to_action: 'Share the campaign',
        },
      ],
    }),
    email_blurb: () => ({
      subject: '[SAMPLE] Offline test subject: care at home',
      body: `[SAMPLE] Offline test email body. Our local hospice helps people spend their last days where they want to be, with the people they love. ${stat(
        2,
      )} This campaign asks you to help more families get that care, by sharing and by visiting the campaign page.${link}`,
    }),
  };

  return async <T>(req: ClaudeRequest<T>): Promise<ClaudeOutcome<T>> => {
    const attempt = (calls.get(req.format) ?? 0) + 1;
    calls.set(req.format, attempt);
    await new Promise((r) => setTimeout(r, 400));
    const parsed = req.schema.safeParse(replies[req.format](attempt));
    if (!parsed.success) return { kind: 'invalid', detail: parsed.error.message };
    return { kind: 'ok', data: parsed.data };
  };
}
