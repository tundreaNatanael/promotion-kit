// The five Sprint 1 formats. Each has a JSON schema (sent to Claude as a structured
// output), its own instructions, a count check, and a mapping from Claude's reply
// to kit items. Claude writes placeholders; toItems swaps them for approved text.

import { z } from 'zod';
import type {
  ApprovedStat,
  Campaign,
  DraftItem,
  EmailBlurbBody,
  FormatKey,
  ItemBody,
  SocialPostBody,
  StatCardBody,
  StoryBody,
  TalkingPointsBody,
} from '../types';
import { SECTION_OF } from '../types';
import { finalizeText } from './guardrail';

export interface GenerationContext {
  campaign: Campaign;
  /** Approved statistics only. */
  stats: ApprovedStat[];
  /** Campaign link with UTM tags, or null when the campaign has none. */
  link: string | null;
}

export interface FormatDef<T> {
  key: FormatKey;
  label: string;
  schema: z.ZodType<T>;
  /** False when the format can't be made for this campaign (stat cards need stats). */
  applies(ctx: GenerationContext): boolean;
  instructions(ctx: GenerationContext): string;
  /** Count and shape checks that a JSON schema can't express. Returns a problem or null. */
  validate(out: T, ctx: GenerationContext): string | null;
  /** Turn Claude's reply into items, with placeholders swapped. */
  toItems(out: T, ctx: GenerationContext): DraftItem[];
  /** Empty items to save when generation fails, for manual writing. */
  emptyItems(ctx: GenerationContext): DraftItem[];
}

const MAX_STAT_CARDS = 6;

function draft(format: FormatKey, position: number, body: ItemBody, statIds: number[], variants: string[] = []): DraftItem {
  return { section: SECTION_OF[format], format, position, body, statIds, variants, flag: null, flagDetail: null };
}

/** Swap placeholders in each text; collect the stats used. */
function finalizeAll(texts: string[], ctx: GenerationContext): { texts: string[]; statIds: number[] } {
  const ids = new Set<number>();
  const out = texts.map((t) => {
    const r = finalizeText(t.trim(), ctx.stats, ctx.link);
    r.statIds.forEach((id) => ids.add(id));
    return r.text;
  });
  return { texts: out, statIds: [...ids] };
}

function normalizeHashtag(tag: string): string {
  const cleaned = tag.trim().replace(/^#+/, '').replace(/\s+/g, '');
  return cleaned ? `#${cleaned}` : '';
}

function cardStats(ctx: GenerationContext): ApprovedStat[] {
  return ctx.stats.slice(0, MAX_STAT_CARDS);
}

const linkRule = (ctx: GenerationContext, what: string) =>
  ctx.link ? `${what} {{link}}` : 'There is no campaign link yet, so do not add one';

// --- Talking points (Arguments) ---------------------------------------------

const talkingPointsSchema = z.object({
  points: z.array(z.string()).describe('Exactly three talking points, one line each.'),
});
type TalkingPointsOut = z.infer<typeof talkingPointsSchema>;

const talkingPoints: FormatDef<TalkingPointsOut> = {
  key: 'talking_points',
  label: 'Talking points',
  schema: talkingPointsSchema,
  applies: () => true,
  instructions: (ctx) =>
    [
      'Write exactly three talking points for this campaign: short arguments a supporter can use when they talk to friends, family or colleagues about why the campaign matters.',
      'Each point is a single line of at most 25 words. Make the three points different from each other: for example, why it matters to patients and families, what the hospice does, and what the listener can do.',
      ctx.stats.length
        ? 'Where an approved statistic makes a point stronger, use its placeholder, at most one per point.'
        : 'There are no approved statistics, so use no figures at all.',
    ].join('\n'),
  validate: (out) => {
    const points = out.points.map((p) => p.trim()).filter(Boolean);
    return points.length === 3 ? null : `Expected exactly 3 talking points, got ${points.length}.`;
  },
  toItems: (out, ctx) => {
    const { texts, statIds } = finalizeAll(out.points.filter((p) => p.trim()), ctx);
    const body: TalkingPointsBody = { points: texts };
    return [draft('talking_points', 0, body, statIds)];
  },
  emptyItems: () => [draft('talking_points', 0, { points: ['', '', ''] } satisfies TalkingPointsBody, [])],
};

// --- Social post with caption variants (Social posts) -----------------------

const socialPostSchema = z.object({
  variants: z.array(z.string()).describe('Exactly five caption variants of the same post.'),
  hashtags: z.array(z.string()).describe('One to three hashtags, without digits.'),
});
type SocialPostOut = z.infer<typeof socialPostSchema>;

const socialPost: FormatDef<SocialPostOut> = {
  key: 'social_post',
  label: 'Social post',
  schema: socialPostSchema,
  applies: () => true,
  instructions: (ctx) =>
    [
      'Write one social media post for supporters to share, as five different caption variants. Different supporters get different variants, so people do not all post identical text.',
      'Every variant carries the same core message but has its own opening line and its own wording.',
      `Each variant is 40 to 80 words, written in the first person as the supporter, and ends with a short call to action. ${linkRule(ctx, 'End each variant with')}.`,
      ctx.stats.length
        ? 'Each variant may use at most one statistic placeholder; use different statistics across the variants where you can.'
        : 'There are no approved statistics, so use no figures at all.',
      'Separately, give one to three hashtags (letters only, no digits) that suit the campaign. Do not put hashtags inside the variants.',
    ].join('\n'),
  validate: (out) => {
    const variants = out.variants.map((v) => v.trim()).filter(Boolean);
    if (variants.length !== 5) return `Expected exactly 5 caption variants, got ${variants.length}.`;
    if (out.hashtags.length > 5) return `Expected at most 3 hashtags, got ${out.hashtags.length}.`;
    return null;
  },
  toItems: (out, ctx) => {
    const { texts, statIds } = finalizeAll(out.variants.filter((v) => v.trim()), ctx);
    const body: SocialPostBody = { hashtags: out.hashtags.map(normalizeHashtag).filter(Boolean).slice(0, 3) };
    return [draft('social_post', 0, body, statIds, texts)];
  },
  emptyItems: () => [draft('social_post', 0, { hashtags: [] } satisfies SocialPostBody, [], ['', '', '', '', ''])],
};

// --- Stat cards (Statistics) -------------------------------------------------

const statCardSchema = z.object({
  cards: z
    .array(
      z.object({
        stat_id: z.number().int().describe('The id of the approved statistic this card shows.'),
        headline: z.string().describe('At most 8 words, shown above the figure. No numbers, no placeholder.'),
        caption: z.string().describe('25 to 60 words posted with the image.'),
      }),
    )
    .describe('One card per requested statistic, in the order given.'),
});
type StatCardOut = z.infer<typeof statCardSchema>;

const statCard: FormatDef<StatCardOut> = {
  key: 'stat_card',
  label: 'Stat card',
  schema: statCardSchema,
  applies: (ctx) => ctx.stats.length > 0,
  instructions: (ctx) =>
    [
      'Write the text for a set of statistic cards: one square image per approved statistic.',
      "The image itself shows the statistic's figure, its claim word for word and its source, so for each card you write only two things:",
      '- headline: at most 8 words, shown above the figure. It frames why the figure matters. It contains no numbers and no placeholder.',
      `- caption: 25 to 60 words that a supporter posts with the image, in the first person. It may quote the card's own statistic with its placeholder. ${linkRule(ctx, 'It may end with')}.`,
      `Return exactly one card for each of these stat_id values, in this order: ${cardStats(ctx)
        .map((s) => s.id)
        .join(', ')}.`,
    ].join('\n'),
  validate: (out, ctx) => {
    const want = cardStats(ctx).map((s) => s.id);
    const got = out.cards.map((c) => c.stat_id);
    const missing = want.filter((id) => !got.includes(id));
    const extra = got.filter((id) => !want.includes(id));
    if (missing.length || extra.length || got.length !== want.length) {
      return `Expected one card for each of stat_id ${want.join(', ')}; got ${got.join(', ') || 'none'}.`;
    }
    if (out.cards.some((c) => !c.headline.trim() || !c.caption.trim())) return 'Every card needs a headline and a caption.';
    return null;
  },
  toItems: (out, ctx) =>
    out.cards.map((card, i) => {
      const { texts, statIds } = finalizeAll([card.headline, card.caption], ctx);
      const body: StatCardBody = { stat_id: card.stat_id, headline: texts[0], caption: texts[1] };
      return draft('stat_card', i, body, [...new Set([card.stat_id, ...statIds])]);
    }),
  emptyItems: (ctx) =>
    cardStats(ctx).map((s, i) => draft('stat_card', i, { stat_id: s.id, headline: '', caption: '' } satisfies StatCardBody, [s.id])),
};

// --- Stories (Stories) ---------------------------------------------------------

const storySchema = z.object({
  stories: z
    .array(
      z.object({
        stat_id: z.number().int().nullable().describe('Id of the approved statistic the story features, or null.'),
        hook: z.string().describe('At most 8 words, large text at the top. No numbers, no placeholder.'),
        body: z.string().describe('At most 30 words under the figure. No numbers, no placeholder.'),
        call_to_action: z.string().describe('At most 6 words, shown on a button. No numbers.'),
      }),
    )
    .describe('Exactly two stories.'),
});
type StoryOut = z.infer<typeof storySchema>;

const story: FormatDef<StoryOut> = {
  key: 'story',
  label: 'Story',
  schema: storySchema,
  applies: () => true,
  instructions: (ctx) =>
    [
      'Write two stories: tall 9:16 images that supporters share to Instagram, Facebook or WhatsApp stories.',
      'Each story has:',
      '- stat_id: the id of one approved statistic the story features, or null for a story without a figure.',
      '- hook: at most 8 words, large text at the top. No numbers, no placeholder.',
      '- body: at most 30 words, a short line under the figure. No numbers, no placeholder.',
      '- call_to_action: at most 6 words, shown on a button at the bottom, such as "Find out how to help". No numbers.',
      ctx.stats.length
        ? 'The first story features the approved statistic that best supports the campaign message. The second story is about people and feelings, with stat_id null. The image shows the statistic itself (figure, claim and source), so do not repeat it in the text.'
        : 'There are no approved statistics, so both stories have stat_id null and use no figures.',
    ].join('\n'),
  validate: (out, ctx) => {
    if (out.stories.length !== 2) return `Expected exactly 2 stories, got ${out.stories.length}.`;
    const ids = new Set(ctx.stats.map((s) => s.id));
    for (const s of out.stories) {
      if (s.stat_id !== null && !ids.has(s.stat_id)) return `stat_id ${s.stat_id} is not an approved statistic.`;
      if (!s.hook.trim() || !s.call_to_action.trim()) return 'Every story needs a hook and a call to action.';
    }
    return null;
  },
  toItems: (out, ctx) =>
    out.stories.map((s, i) => {
      const { texts, statIds } = finalizeAll([s.hook, s.body, s.call_to_action], ctx);
      const body: StoryBody = { stat_id: s.stat_id, hook: texts[0], body: texts[1], call_to_action: texts[2] };
      const ids = s.stat_id !== null ? [s.stat_id, ...statIds] : statIds;
      return draft('story', i, body, [...new Set(ids)]);
    }),
  emptyItems: () => [draft('story', 0, { stat_id: null, hook: '', body: '', call_to_action: '' } satisfies StoryBody, [])],
};

// --- Email blurb (Email) -------------------------------------------------------

const emailSchema = z.object({
  subject: z.string().describe('At most 10 words.'),
  body: z.string().describe('About 120 words of plain text.'),
});
type EmailOut = z.infer<typeof emailSchema>;

const emailBlurb: FormatDef<EmailOut> = {
  key: 'email_blurb',
  label: 'Email blurb',
  schema: emailSchema,
  applies: () => true,
  instructions: (ctx) =>
    [
      'Write a short email blurb that a supporter or a partner organisation can paste into a newsletter, or into an email to colleagues, customers or friends.',
      'Give a subject line of at most 10 words, and a body of about 120 words (between 100 and 140).',
      `The body explains the campaign, why it matters and what the reader can do. ${linkRule(ctx, 'It ends with')}.`,
      ctx.stats.length ? 'Use one or two statistic placeholders where they help.' : 'There are no approved statistics, so use no figures at all.',
      'Plain text only: no markdown, no greeting placeholders such as [Name], and no signature.',
    ].join('\n'),
  validate: (out) => (out.subject.trim() && out.body.trim() ? null : 'The email needs a subject and a body.'),
  toItems: (out, ctx) => {
    const { texts, statIds } = finalizeAll([out.subject, out.body], ctx);
    const body: EmailBlurbBody = { subject: texts[0], body: texts[1] };
    return [draft('email_blurb', 0, body, statIds)];
  },
  emptyItems: () => [draft('email_blurb', 0, { subject: '', body: '' } satisfies EmailBlurbBody, [])],
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const FORMATS: FormatDef<any>[] = [talkingPoints, statCard, socialPost, story, emailBlurb];

export function formatDef(key: FormatKey): FormatDef<unknown> {
  const def = FORMATS.find((f) => f.key === key);
  if (!def) throw new Error(`Unknown format ${key}`);
  return def;
}

/** The text fields of an item that the guardrail checks. */
export function itemTexts(format: FormatKey, body: ItemBody, variants: readonly string[]): string[] {
  switch (format) {
    case 'talking_points':
      return (body as TalkingPointsBody).points;
    case 'social_post':
      return [...variants, ...(body as SocialPostBody).hashtags];
    case 'stat_card': {
      const b = body as StatCardBody;
      return [b.headline, b.caption];
    }
    case 'story': {
      const b = body as StoryBody;
      return [b.hook, b.body, b.call_to_action];
    }
    case 'email_blurb': {
      const b = body as EmailBlurbBody;
      return [b.subject, b.body];
    }
  }
}
