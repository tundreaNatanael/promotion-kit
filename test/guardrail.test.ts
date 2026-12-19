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

describe('Romanian number words', () => {
  it('reads number words with or without diacritics', () => {
    expect(norms('Trei din zece, șapte, sapte, şapte, opt oameni, nouă zile')).toEqual(['3', '10', '7', '7', '7', '8', '9']);
  });

  it('reads "tens și unit" as one number', () => {
    expect(norms('douăzeci și cinci de familii, nouăzeci și nouă, treizeci și unu')).toEqual(['25', '99', '31']);
  });

  it('reads fractions, scale and quantity words', () => {
    expect(norms('jumătate dintre îngrijitori, o sută de voluntari, sute de familii, zeci, mii, două milioane, jumatate')).toEqual([
      'word:jumătate',
      '100',
      'word:sute',
      'word:zeci',
      'word:mii',
      '2',
      'word:milioane',
      'word:jumătate',
    ]);
  });

  it('reads "o mie" as 1000 but not "mie" meaning "to me"', () => {
    expect(norms('o mie de oameni')).toEqual(['1000']);
    expect(norms('Mie îmi pasă de ei.')).toEqual([]);
  });

  it('does not count words that only look like numbers', () => {
    // a new campaign / the new team / the second day / percent
    expect(norms('O nouă campanie începe, iar noua echipă e aici. În a doua zi ajutăm. Procentul la sută.')).toEqual([]);
    expect(norms('You can opt in or opt out of updates.')).toEqual([]);
  });

  it('does not count ordinary Romanian prose', () => {
    expect(norms('Ajută-ne să îngrijim mai mulți oameni acasă. Fiecare gest contează, un om, o clipă.')).toEqual([]);
  });

  describe('against approved statistics', () => {
    const RO_STATS: ApprovedStat[] = [
      {
        id: 11,
        claim: '[SAMPLE] Șapte din zece oameni preferă să fie îngrijiți acasă',
        value: '7 din 10',
        source_title: '[SAMPLE] Sondaj',
        source_url: null,
      },
      { id: 12, claim: '[SAMPLE] 25 de familii au primit ajutor', value: '25', source_title: '[SAMPLE] Raport', source_url: null },
    ];

    it('rejects a number spelled out in Romanian that no approved statistic has', () => {
      const r = checkTexts(['Trei familii din zece au nevoie de ajutor.'], RO_STATS);
      expect(r.ok).toBe(false);
      expect(r.problems).toHaveLength(1);
      expect(r.problems[0]).toMatch(/^"Trei" is not in an approved statistic/);
    });

    it('accepts a number word that an approved statistic has, in words or digits', () => {
      expect(checkTexts(['Șapte din zece oameni, adică 7 din 10.'], RO_STATS).ok).toBe(true);
      expect(checkTexts(['Douăzeci și cinci de familii, sau 25.'], RO_STATS).ok).toBe(true);
    });

    it('rejects a compound that adds up to a different number', () => {
      const r = checkTexts(['Treizeci și cinci de familii.'], RO_STATS);
      expect(r.ok).toBe(false);
      expect(r.problems[0]).toMatch(/^"Treizeci și cinci" is not in an approved statistic/);
    });

    it('catches numbers typed without diacritics when there are no approved statistics', () => {
      const r = checkTexts(['Sapte familii, jumatate dintre ele.'], []);
      expect(r.ok).toBe(false);
      expect(r.problems).toHaveLength(2);
    });

    it('passes ordinary Romanian prose and English prose', () => {
      expect(checkTexts(['Ajută-ne să îngrijim mai mulți oameni acasă. O nouă campanie începe.'], RO_STATS).ok).toBe(true);
      expect(checkTexts(['You can opt in or opt out of updates.'], RO_STATS).ok).toBe(true);
    });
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
