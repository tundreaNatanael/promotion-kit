import { describe, expect, it } from 'vitest';
import {
  allowedNumbers,
  checkTexts,
  extractNumbers,
  finalizeText,
  renderStat,
  statsQuoted,
  swapLink,
  swapPlaceholders,
} from '../worker/generate/guardrail';
import type { ApprovedStat } from '../worker/types';

// Invented figures for tests only. Not real statistics.
const STATS: ApprovedStat[] = [
  {
    id: 3,
    claim: '[SAMPLE] 7 in 10 people would prefer to be cared for at home.',
    value: '7 in 10',
    source_title: '[SAMPLE] Placeholder survey 2024',
    source_url: 'https://example.org/sample-survey',
  },
  {
    id: 5,
    claim: '[SAMPLE] The hospice supported 1,200 families last year',
    value: '1,200',
    source_title: '[SAMPLE] Placeholder annual report',
    source_url: null,
  },
  {
    id: 8,
    claim: '[SAMPLE] Nearly half of carers feel isolated, and 4.5 hours of respite helps',
    value: '4.5 hours',
    source_title: '[SAMPLE] Placeholder carers study',
    source_url: null,
  },
];

const norms = (text: string) => extractNumbers(text).map((t) => t.norm);

describe('swapPlaceholders', () => {
  it('replaces a placeholder with the approved claim and its source', () => {
    const r = swapPlaceholders('Did you know? {{stat:3}}. Please help.', STATS);
    expect(r.text).toBe(
      'Did you know? [SAMPLE] 7 in 10 people would prefer to be cared for at home (Source: [SAMPLE] Placeholder survey 2024). Please help.',
    );
    expect(r.statIds).toEqual([3]);
    expect(r.unknownIds).toEqual([]);
  });

  it('tolerates spacing and case inside the placeholder', () => {
    expect(swapPlaceholders('{{ STAT : 5 }}', STATS).text).toBe(renderStat(STATS[1]));
  });

  it('keeps unknown placeholders and reports them', () => {
    const r = swapPlaceholders('{{stat:99}} and {{stat:3}}', STATS);
    expect(r.unknownIds).toEqual([99]);
    expect(r.statIds).toEqual([3]);
    expect(r.text).toContain('{{stat:99}}');
  });
});

describe('swapLink', () => {
  it('inserts the campaign link', () => {
    expect(swapLink('Find out more: {{link}}', 'https://example.org/c?utm_source=pk')).toBe(
      'Find out more: https://example.org/c?utm_source=pk',
    );
  });
  it('drops the placeholder when there is no link', () => {
    expect(swapLink('Find out more {{link}}', null)).toBe('Find out more');
  });
});

describe('extractNumbers', () => {
  it('reads digits, thousands separators, decimals, percentages and ordinals', () => {
    expect(norms('1,200 families, 45% of carers, 4.50 hours, the 2nd year, 0800')).toEqual(['1200', '45', '4.5', '2', '800']);
  });

  it('reads number words, compounds and quantity words', () => {
    expect(norms('Seven in ten, twenty-five nurses, a hundred, half of us, thousands more')).toEqual([
      '7',
      '10',
      '25',
      '100',
      'word:half',
      'word:thousands',
    ]);
  });

  it('does not count "one" or words that merely contain a number word', () => {
    expect(norms('No one should face this alone. One tap, someone, often, behalf, tension, weight.')).toEqual([]);
  });

  it('reads digits in hashtags and emoji keycaps', () => {
    expect(norms('#Hospice2027 1️⃣')).toEqual(['2027', '1']);
  });

  it('reads numeric symbols such as ½', () => {
    expect(norms('½ of carers')).toEqual(['symbol:½']);
  });

  it('ignores digits inside URLs', () => {
    expect(norms('Visit https://example.org/2024/page?id=77 or www.example.org/55 today')).toEqual([]);
  });
});

describe('allowedNumbers', () => {
  it('collects numbers from claim, value and source title', () => {
    const allowed = allowedNumbers(STATS);
    for (const n of ['7', '10', '2024', '1200', '4.5', 'word:half']) expect(allowed.has(n)).toBe(true);
    expect(allowed.has('80')).toBe(false);
  });
});

describe('checkTexts', () => {
  it('passes text with no numbers', () => {
    expect(checkTexts(['Every family deserves care and comfort.'], STATS)).toEqual({ ok: true, problems: [] });
  });

  it('passes text after placeholders are swapped, including the year in a source title', () => {
    const text = finalizeText('{{stat:3}}. And {{stat:5}}. {{link}}', STATS, 'https://example.org/c?utm_campaign=x1').text;
    expect(checkTexts([text], STATS).ok).toBe(true);
  });

  it('fails a figure Claude invented', () => {
    const r = checkTexts(['We helped 80% of local families.'], STATS);
    expect(r.ok).toBe(false);
    expect(r.problems[0]).toMatch(/"80" is not in an approved statistic/);
  });

  it('fails a changed figure even when it is close to an approved one', () => {
    expect(checkTexts(['We supported 1,250 families.'], STATS).ok).toBe(false);
    expect(checkTexts(['8 in 10 people prefer home.'], STATS).ok).toBe(false);
  });

  it('passes the same figure written differently', () => {
    expect(checkTexts(['Seven in ten people would prefer it.'], STATS).ok).toBe(true);
    expect(checkTexts(['1200 families'], STATS).ok).toBe(true);
    expect(checkTexts(['4.50 hours'], STATS).ok).toBe(true);
  });

  it('fails number words that are not in an approved statistic', () => {
    const r = checkTexts(['Three nurses cover dozens of homes.'], STATS);
    expect(r.ok).toBe(false);
    expect(r.problems).toHaveLength(2);
  });

  it('passes a quantity word only when an approved statistic uses it', () => {
    expect(checkTexts(['Nearly half of carers feel alone.'], STATS).ok).toBe(true);
    expect(checkTexts(['Thousands of people need us.'], STATS).ok).toBe(false);
  });

  it('fails a year in a hashtag', () => {
    expect(checkTexts(['#Hospice2027'], STATS).ok).toBe(false);
  });

  it('fails an unknown placeholder left in the text', () => {
    const text = finalizeText('Look: {{stat:99}}.', STATS, null).text;
    const r = checkTexts([text], STATS);
    expect(r.ok).toBe(false);
    expect(r.problems[0]).toMatch(/Unknown statistic placeholder \{\{stat:99\}\}/);
  });

  it('fails malformed placeholders', () => {
    expect(checkTexts(['{{stat:three}} matters'], STATS).ok).toBe(false);
    expect(checkTexts(['{stat:3} matters'], STATS).ok).toBe(false);
    expect(checkTexts(['{{figure}} matters'], STATS).ok).toBe(false);
  });

  it('fails a placeholder for a stat that is not approved', () => {
    // Stat 3 is not in this list, so it is not approved for the check.
    const r = checkTexts([finalizeText('{{stat:3}}.', [STATS[1]], null).text], [STATS[1]]);
    expect(r.ok).toBe(false);
  });

  it('checks every text and reports each problem once', () => {
    const r = checkTexts(['We helped 80 people.', 'Fine text.', 'Again 80 people.'], STATS);
    expect(r.ok).toBe(false);
    expect(r.problems).toHaveLength(2); // the same number in two different places
  });

  it('passes when there are no approved statistics and no numbers', () => {
    expect(checkTexts(['Care for everyone.'], []).ok).toBe(true);
    expect(checkTexts(['Care for 7 people.'], []).ok).toBe(false);
  });
});

describe('statsQuoted', () => {
  it('finds approved stats quoted in edited text', () => {
    const text = `I learned that ${renderStat(STATS[1])}.`;
    expect(statsQuoted([text], STATS)).toEqual([5]);
  });
});
