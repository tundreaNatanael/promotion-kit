// Statistic guardrail.
//
// Claude never writes figures. It writes placeholders such as {{stat:3}}, and the
// server swaps each one for the approved claim plus its source. After the swap,
// every number left in the text must also appear in an approved statistic;
// anything else fails the item. The same check runs again when an admin edits an item.
//
// "Number" is read broadly: digits (12, 1,200, 4.5, 2nd, #Hospice2027), number
// words ("seven", "twenty-five", "hundred"), fraction and magnitude words ("half",
// "thousands") and numeric symbols such as "½". Number words are read in English and
// Romanian ("șapte", "douăzeci și cinci", "jumătate"). The word "one" is not counted:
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

// Romanian. Claude writes in the language of the campaign message, so a number spelled out
// in Romanian must be caught like an English one. Diacritics are optional ("șapte" or
// "sapte"), because admins often type without them. "unu"/"una" and the articles "un"/"o"
// are not counted on their own, like "one" in English.
const RO_UNITS: Record<string, number> = {
  doi: 2, două: 2, trei: 3, patru: 4, cinci: 5, șase: 6, șapte: 7, opt: 8, nouă: 9, zece: 10,
  unsprezece: 11, doisprezece: 12, douăsprezece: 12, treisprezece: 13, paisprezece: 14,
  cincisprezece: 15, șaisprezece: 16, șaptesprezece: 17, optsprezece: 18, nouăsprezece: 19,
};
const RO_TENS: Record<string, number> = {
  douăzeci: 20, treizeci: 30, patruzeci: 40, cincizeci: 50, șaizeci: 60, șaptezeci: 70, optzeci: 80, nouăzeci: 90,
};
const RO_SCALE: Record<string, number> = { sută: 100, milion: 1_000_000, miliard: 1_000_000_000, duzină: 12 };
const RO_QUANTITY = [
  'jumătate', 'jumătăți', 'sfert', 'sferturi', 'treime', 'treimi', 'sute', 'mii', 'milioane', 'miliarde', 'zeci', 'duzini',
];
const RO_ONES = new Set(['unu', 'una', 'unul']); // only inside "douăzeci și unu"
const RO_AND = new Set(['și', 'si']);

/** Lower case, with the cedilla letters (ş ţ) turned into the correct comma letters (ș ț). */
const roCanon = (word: string) => word.toLowerCase().replace(/ş/g, 'ș').replace(/ţ/g, 'ț');
const stripMarks = (word: string) => word.normalize('NFD').replace(/\p{M}/gu, '');

/** Romanian number word (with and without diacritics) to its comparison form. */
const RO_NORMS = new Map<string, string>();
function addRomanian(word: string, norm: string, withoutMarks = true): void {
  RO_NORMS.set(word, norm);
  if (withoutMarks) RO_NORMS.set(stripMarks(word), norm);
}
// "noua" without its "ă" is mostly "the new" (noua campanie), so only "nouă" counts.
for (const [w, n] of Object.entries(RO_UNITS)) addRomanian(w, String(n), w !== 'nouă');
for (const [w, n] of Object.entries(RO_TENS)) addRomanian(w, String(n));
for (const [w, n] of Object.entries(RO_SCALE)) addRomanian(w, String(n));
for (const w of RO_QUANTITY) addRomanian(w, `word:${w}`);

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

type WordMatch = RegExpMatchArray;

/** The text between two words is only spaces: they sit side by side in one sentence. */
function sideBySide(text: string, a: WordMatch, b: WordMatch): boolean {
  return /^[ \t\u00a0]+$/.test(text.slice((a.index ?? 0) + a[0].length, b.index ?? 0));
}

/** The word right before words[i], lower case, or "" when there is none in the same sentence. */
function previousWord(text: string, words: WordMatch[], i: number): string {
  if (i === 0 || !sideBySide(text, words[i - 1], words[i])) return '';
  return words[i - 1][0].toLowerCase().split(/[-\u2010\u2011]/).pop() ?? '';
}

/** douăzeci și cinci: a Romanian tens word, "și", then a unit, read as one number (25). */
function romanianTensAndUnit(text: string, words: WordMatch[], i: number): NumberToken | null {
  const [tensWord, andWord, unitWord] = [words[i], words[i + 1], words[i + 2]];
  if (!andWord || !unitWord || !sideBySide(text, tensWord, andWord) || !sideBySide(text, andWord, unitWord)) return null;
  const tens = RO_NORMS.get(roCanon(tensWord[0]));
  if (!tens || !/^[2-9]0$/.test(tens) || !RO_AND.has(roCanon(andWord[0]))) return null;
  const unitText = roCanon(unitWord[0]);
  const unit = RO_ONES.has(unitText) ? '1' : RO_NORMS.get(unitText);
  if (!unit || !/^[1-9]$/.test(unit)) return null;
  const index = tensWord.index ?? 0;
  const end = (unitWord.index ?? 0) + unitWord[0].length;
  return { raw: text.slice(index, end), norm: String(Number(tens) + Number(unit)), index };
}

/**
 * The comparison form of one Romanian number word, or undefined. A few words are only numbers
 * in some company, and the rest of the time they are ordinary words:
 * "o nouă campanie" (a new one), "a doua zi" (the second), "mie" ("o mie" is 1000, otherwise
 * it is "to me"), "la sută" (percent), and the English "opt in".
 */
function romanianNorm(part: string, prev: string, next: string): string | undefined {
  const w = roCanon(part);
  if (w === 'nouă' && prev === 'o') return undefined;
  if (w === 'doua' && prev === 'a') return undefined;
  if (w === 'mie') return prev === 'o' ? '1000' : undefined;
  if ((w === 'sută' || w === 'suta') && prev === 'la') return undefined;
  if (w === 'opt' && /^(in|out|for|to|into)$/.test(next)) return undefined;
  return RO_NORMS.get(w);
}

function wordTokens(text: string): NumberToken[] {
  const out: NumberToken[] = [];
  const words = [...text.matchAll(/\p{L}+(?:[-\u2010\u2011]\p{L}+)*/gu)];
  for (let i = 0; i < words.length; i++) {
    const raw = words[i][0];
    const index = words[i].index ?? 0;
    const parts = raw.toLowerCase().split(/[-\u2010\u2011]/);
    // twenty-five, ninety-nine
    if (parts.length === 2 && parts[0] in TENS_WORDS && parts[1] in UNIT_WORDS && UNIT_WORDS[parts[1]] < 10) {
      out.push({ raw, norm: String(TENS_WORDS[parts[0]] + UNIT_WORDS[parts[1]]), index });
      continue;
    }
    // douăzeci și cinci
    const combined = romanianTensAndUnit(text, words, i);
    if (combined) {
      out.push(combined);
      i += 2;
      continue;
    }
    const following = i + 1 < words.length && sideBySide(text, words[i], words[i + 1]) ? words[i + 1][0].toLowerCase() : '';
    let prev = previousWord(text, words, i);
    for (const [k, part] of parts.entries()) {
      if (part in UNIT_WORDS) out.push({ raw, norm: String(UNIT_WORDS[part]), index });
      else if (part in TENS_WORDS) out.push({ raw, norm: String(TENS_WORDS[part]), index });
      else if (part in SCALE_WORDS) out.push({ raw, norm: String(SCALE_WORDS[part]), index });
      else if (QUANTITY_WORDS.has(part)) out.push({ raw, norm: `word:${part}`, index });
      else {
        const norm = romanianNorm(part, prev, k + 1 < parts.length ? parts[k + 1] : following);
        if (norm) out.push({ raw, norm, index });
      }
      prev = part;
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
