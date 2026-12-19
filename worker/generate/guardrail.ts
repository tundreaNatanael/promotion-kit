// Statistic guardrail.
//
// Claude never writes figures. It writes placeholders such as {{stat:3}}, and the
// server swaps each one for the approved claim plus its source. After the swap,
// every number left in the text must also appear in an approved statistic;
// anything else fails the item. The same check runs again when an admin edits an item.
//
// "Number" is read broadly: digits (12, 1,200, 4.5, 2nd, #Hospice2027), number
// words ("seven", "twenty-five", "hundred"), fraction and magnitude words ("half",
// "thousands") and numeric symbols such as "½". The word "one" is not counted:
// it is too common in ordinary prose ("one tap", "no one") to treat as a figure.
// Digits inside URLs are ignored, because links are not claims.

import type { ApprovedStat } from '../types';

const STAT_PLACEHOLDER = /\{\{\s*stat\s*:\s*(\d+)\s*\}\}/gi;
const LINK_PLACEHOLDER = /\{\{\s*link\s*\}\}/gi;
const URL_PATTERN = /\bhttps?:\/\/[^\s)\]>"']+|\bwww\.[^\s)\]>"']+/gi;

/** The text a stat placeholder becomes: the approved claim, then its source. */
export function renderStat(stat: ApprovedStat): string {
  const claim = stat.claim.trim().replace(/[.!\s]+$/u, '');
  return `${claim} (Source: ${stat.source_title.trim()})`;
}

export interface SwapResult {
  text: string;
  /** Approved stats the text now quotes. */
  statIds: number[];
  /** Placeholder ids that match no approved stat. They stay in the text. */
  unknownIds: number[];
}

/** Replace every {{stat:N}} with the approved claim and source of stat N. */
export function swapPlaceholders(text: string, stats: readonly ApprovedStat[]): SwapResult {
  const byId = new Map(stats.map((s) => [s.id, s]));
  const used = new Set<number>();
  const unknown = new Set<number>();
  const swapped = text.replace(STAT_PLACEHOLDER, (match, idText: string) => {
    const stat = byId.get(Number(idText));
    if (!stat) {
      unknown.add(Number(idText));
      return match;
    }
    used.add(stat.id);
    return renderStat(stat);
  });
  return { text: swapped, statIds: [...used], unknownIds: [...unknown] };
}

/** Replace {{link}} with the campaign link, or drop it when there is none. */
export function swapLink(text: string, link: string | null): string {
  if (link) return text.replace(LINK_PLACEHOLDER, link);
  return text
    .replace(LINK_PLACEHOLDER, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .trim();
}

// --- Number extraction -------------------------------------------------------

const UNIT_WORDS: Record<string, number> = {
  zero: 0, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS_WORDS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SCALE_WORDS: Record<string, number> = {
  hundred: 100, thousand: 1000, million: 1_000_000, billion: 1_000_000_000, dozen: 12,
};
/** Words that state a quantity but have no single digit form. They pass only
 * if the same word appears in an approved statistic. */
const QUANTITY_WORDS = new Set([
  'half', 'halves', 'quarter', 'quarters', 'dozens', 'hundreds', 'thousands', 'millions', 'billions',
]);

/** A number found in text: what was written, and the form used for comparison. */
export interface NumberToken {
  raw: string;
  norm: string;
  index: number;
}

function normalizeDigits(part: string): string {
  if (part.includes('.')) {
    const [intPart, fracPart] = part.split('.');
    const int = intPart.replace(/^0+(?=\d)/, '');
    const frac = fracPart.replace(/0+$/, '');
    return frac ? `${int}.${frac}` : int;
  }
  return part.replace(/^0+(?=\d)/, '');
}

function digitTokens(text: string): NumberToken[] {
  const out: NumberToken[] = [];
  for (const m of text.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const raw = m[0];
    const index = m.index ?? 0;
    if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(raw)) {
      // Thousands grouping: 1,200 or 12,500.50
      out.push({ raw, norm: normalizeDigits(raw.replace(/,/g, '')), index });
      continue;
    }
    for (const piece of raw.split(',')) {
      const dots = piece.split('.').length - 1;
      if (dots <= 1) {
        out.push({ raw: piece, norm: normalizeDigits(piece), index });
      } else {
        // 19.12.2026 or 1.2.3: each part is its own number.
        for (const p of piece.split('.')) out.push({ raw: p, norm: normalizeDigits(p), index });
      }
    }
  }
  return out;
}

function wordTokens(text: string): NumberToken[] {
  const out: NumberToken[] = [];
  for (const m of text.matchAll(/\p{L}+(?:[-\u2010\u2011]\p{L}+)*/gu)) {
    const raw = m[0];
    const index = m.index ?? 0;
    const parts = raw.toLowerCase().split(/[-\u2010\u2011]/);
    // twenty-five, ninety-nine
    if (parts.length === 2 && parts[0] in TENS_WORDS && parts[1] in UNIT_WORDS && UNIT_WORDS[parts[1]] < 10) {
      out.push({ raw, norm: String(TENS_WORDS[parts[0]] + UNIT_WORDS[parts[1]]), index });
      continue;
    }
    for (const part of parts) {
      if (part in UNIT_WORDS) out.push({ raw, norm: String(UNIT_WORDS[part]), index });
      else if (part in TENS_WORDS) out.push({ raw, norm: String(TENS_WORDS[part]), index });
      else if (part in SCALE_WORDS) out.push({ raw, norm: String(SCALE_WORDS[part]), index });
      else if (QUANTITY_WORDS.has(part)) out.push({ raw, norm: `word:${part}`, index });
    }
  }
  return out;
}

function symbolTokens(text: string): NumberToken[] {
  const out: NumberToken[] = [];
  // Non-ASCII decimal digits (e.g. fullwidth) and other numeric symbols (½, ², Ⅻ).
  for (const m of text.matchAll(/[\p{No}\p{Nl}]|(?![0-9])\p{Nd}/gu)) {
    out.push({ raw: m[0], norm: `symbol:${m[0]}`, index: m.index ?? 0 });
  }
  return out;
}

/** Every number in the text, URLs excluded. */
export function extractNumbers(text: string): NumberToken[] {
  const clean = text.replace(URL_PATTERN, (url) => ' '.repeat(url.length));
  return [...digitTokens(clean), ...wordTokens(clean), ...symbolTokens(clean)].sort((a, b) => a.index - b.index);
}

/** The numbers that approved statistics contain: claim, value and source title. */
export function allowedNumbers(stats: readonly ApprovedStat[]): Set<string> {
  const allowed = new Set<string>();
  for (const s of stats) {
    for (const t of extractNumbers(`${s.claim}\n${s.value}\n${s.source_title}`)) allowed.add(t.norm);
  }
  return allowed;
}

// --- The check ---------------------------------------------------------------

export interface GuardrailResult {
  ok: boolean;
  problems: string[];
}

function snippet(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 30);
  const end = Math.min(text.length, index + length + 30);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`;
}

/**
 * Check final text (after placeholders were swapped) against the approved stats.
 * Returns one problem per unapproved number, unknown placeholder or malformed
 * placeholder. An empty list means the text is safe to show.
 */
export function checkTexts(texts: readonly string[], stats: readonly ApprovedStat[]): GuardrailResult {
  const allowed = allowedNumbers(stats);
  const problems: string[] = [];
  const seen = new Set<string>();
  const add = (p: string) => {
    if (!seen.has(p)) {
      seen.add(p);
      problems.push(p);
    }
  };

  for (const text of texts) {
    for (const m of text.matchAll(STAT_PLACEHOLDER)) {
      add(`Unknown statistic placeholder ${m[0]}: no approved statistic has id ${m[1]}`);
    }
    // Anything left that looks like a placeholder is malformed: {{stat:x}}, {stat:1}, {{figure}}.
    const withoutKnown = text.replace(STAT_PLACEHOLDER, '');
    for (const m of withoutKnown.matchAll(/\{\{[^}]*\}\}|\{\{|\}\}|\{\s*stat[^}]*\}/gi)) {
      add(`Malformed placeholder "${m[0]}"`);
    }
    for (const t of extractNumbers(text)) {
      if (!allowed.has(t.norm)) {
        add(`"${t.raw}" is not in an approved statistic (in "${snippet(text, t.index, t.raw.length)}")`);
      }
    }
  }
  return { ok: problems.length === 0, problems };
}

/** Swap stat placeholders and the link placeholder, as one step. */
export function finalizeText(text: string, stats: readonly ApprovedStat[], link: string | null): SwapResult {
  const swapped = swapPlaceholders(text, stats);
  return { ...swapped, text: swapLink(swapped.text, link) };
}

/** Ids of approved stats whose rendered claim appears in any of the texts. */
export function statsQuoted(texts: readonly string[], stats: readonly ApprovedStat[]): number[] {
  return stats
    .filter((s) => {
      const claim = s.claim.trim().replace(/[.!\s]+$/u, '');
      return texts.some((t) => t.includes(claim));
    })
    .map((s) => s.id);
}
