// Generation flow with Claude replaced by a scripted caller: stop reasons are
// flagged, a guardrail failure is regenerated once, then flagged for editing.

import { describe, expect, it } from 'vitest';
import { FORMATS, type GenerationContext } from '../worker/generate/formats';
import { generateFormat, systemPrompt, type ClaudeCaller, type ClaudeOutcome, type ClaudeRequest } from '../worker/generate/generator';
import type { ApprovedStat, FormatKey } from '../worker/types';

const STATS: ApprovedStat[] = [
  {
    id: 3,
    claim: '[SAMPLE] 7 in 10 people would prefer to be cared for at home',
    value: '7 in 10',
    source_title: '[SAMPLE] Placeholder survey',
    source_url: null,
  },
];

const CTX: GenerationContext = {
  campaign: { id: 1, name: '[SAMPLE] TBA campaign', message: '[SAMPLE] Help us care for more people at home.', landing_url: null, starts_on: null, ends_on: null },
  stats: STATS,
  link: 'https://example.org/tba?utm_source=promotion-kit',
};

const def = (key: FormatKey) => FORMATS.find((f) => f.key === key)!;

/** A caller that returns the scripted outcomes in order and records each request. */
function scripted(outcomes: ClaudeOutcome<unknown>[]) {
  const requests: ClaudeRequest<unknown>[] = [];
  const call: ClaudeCaller = async <T>(req: ClaudeRequest<T>) => {
    requests.push(req as ClaudeRequest<unknown>);
    const next = outcomes.shift();
    if (!next) throw new Error('No more scripted replies');
    return next as ClaudeOutcome<T>;
  };
  return { call, requests };
}

const goodPoints = { kind: 'ok' as const, data: { points: ['Care at home matters.', '{{stat:3}}.', 'Share this {{link}}'] } };
const badPoints = { kind: 'ok' as const, data: { points: ['We helped 80% of families.', '{{stat:3}}.', 'Share this.'] } };

describe('generateFormat', () => {
  it('saves clean items after one call, with placeholders swapped', async () => {
    const { call, requests } = scripted([goodPoints]);
    const r = await generateFormat(def('talking_points'), CTX, call);
    expect(requests).toHaveLength(1);
    expect(r.attempts).toBe(1);
    expect(r.items).toHaveLength(1);
    const item = r.items[0];
    expect(item.flag).toBeNull();
    expect(item.section).toBe('Arguments');
    expect(item.statIds).toEqual([3]);
    expect((item.body as { points: string[] }).points[1]).toBe(
      '[SAMPLE] 7 in 10 people would prefer to be cared for at home (Source: [SAMPLE] Placeholder survey).',
    );
    expect((item.body as { points: string[] }).points[2]).toBe('Share this https://example.org/tba?utm_source=promotion-kit');
  });

  it('regenerates once when the guardrail fails, and tells Claude why', async () => {
    const { call, requests } = scripted([badPoints, goodPoints]);
    const r = await generateFormat(def('talking_points'), CTX, call);
    expect(requests).toHaveLength(2);
    expect(requests[1].user).toMatch(/not approved statistics: "80"/);
    expect(r.attempts).toBe(2);
    expect(r.items[0].flag).toBeNull();
  });

  it('flags the item for manual editing when the second attempt also fails', async () => {
    const { call, requests } = scripted([badPoints, badPoints]);
    const r = await generateFormat(def('talking_points'), CTX, call);
    expect(requests).toHaveLength(2);
    expect(r.items[0].flag).toBe('unapproved_number');
    expect(r.items[0].flagDetail).toMatch(/"80" is not in an approved statistic/);
    // The failing text is kept so the admin can fix it.
    expect((r.items[0].body as { points: string[] }).points[0]).toBe('We helped 80% of families.');
  });

  it('flags only the items that fail when a format makes several', async () => {
    const ctx2: GenerationContext = {
      ...CTX,
      stats: [...STATS, { ...STATS[0], id: 4, claim: '[SAMPLE] Many carers need a break', value: 'Many' }],
    };
    const twoCards = {
      kind: 'ok' as const,
      data: {
        cards: [
          { stat_id: 3, headline: 'Home is where care is', caption: '{{stat:3}}.' },
          { stat_id: 4, headline: 'Top 5 reasons to care', caption: '{{stat:4}}.' },
        ],
      },
    };
    const { call } = scripted([twoCards, twoCards]);
    const r = await generateFormat(def('stat_card'), ctx2, call);
    expect(r.items.map((i) => i.flag)).toEqual([null, 'unapproved_number']);
  });

  it('flags a refused reply after retrying once', async () => {
    const refused = { kind: 'refused' as const, detail: 'Claude declined to write this (general_harms).' };
    const { call, requests } = scripted([refused, refused]);
    const r = await generateFormat(def('email_blurb'), CTX, call);
    expect(requests).toHaveLength(2);
    expect(r.items).toHaveLength(1);
    expect(r.items[0].flag).toBe('refused');
    expect(r.items[0].body).toEqual({ subject: '', body: '' });
  });

  it('flags a cut-off reply', async () => {
    const cut = { kind: 'cut_off' as const, detail: "Claude's reply was cut off (max_tokens)." };
    const { call } = scripted([cut, cut]);
    const r = await generateFormat(def('social_post'), CTX, call);
    expect(r.items[0].flag).toBe('cut_off');
    expect(r.items[0].variants).toHaveLength(5);
  });

  it('recovers when only the first reply is refused', async () => {
    const refused = { kind: 'refused' as const, detail: 'declined' };
    const { call } = scripted([refused, goodPoints]);
    const r = await generateFormat(def('talking_points'), CTX, call);
    expect(r.items[0].flag).toBeNull();
  });

  it('retries when the reply has the wrong number of items', async () => {
    const twoPoints = { kind: 'ok' as const, data: { points: ['One.', 'Two.'] } };
    const { call, requests } = scripted([twoPoints, goodPoints]);
    const r = await generateFormat(def('talking_points'), CTX, call);
    expect(requests[1].user).toMatch(/Expected exactly 3 talking points, got 2/);
    expect(r.items[0].flag).toBeNull();
  });

  it('makes five caption variants and normalises hashtags', async () => {
    const post = {
      kind: 'ok' as const,
      data: {
        variants: ['A {{link}}', 'B {{link}}', 'C {{link}}', '{{stat:3}}. D {{link}}', 'E {{link}}'],
        hashtags: ['CareAtHome', '#Hospice Care'],
      },
    };
    const { call } = scripted([post]);
    const r = await generateFormat(def('social_post'), CTX, call);
    expect(r.items[0].variants).toHaveLength(5);
    expect(r.items[0].body).toEqual({ hashtags: ['#CareAtHome', '#HospiceCare'] });
    expect(r.items[0].statIds).toEqual([3]);
  });
});

describe('systemPrompt language', () => {
  const romanian: GenerationContext = {
    ...CTX,
    campaign: { ...CTX.campaign, name: 'Acasă, lângă cei dragi', message: 'Ajută-ne să îngrijim mai mulți oameni acasă.' },
  };

  it('tells Claude to write in the language of the campaign message, not English', () => {
    const prompt = systemPrompt(romanian);
    expect(prompt).toMatch(/language of the campaign message/);
    expect(prompt).toMatch(/never in English/);
    expect(prompt).not.toMatch(/plain English/);
  });

  it('still carries the campaign text as the hospice wrote it', () => {
    expect(systemPrompt(romanian)).toContain('Ajută-ne să îngrijim mai mulți oameni acasă.');
  });
});
