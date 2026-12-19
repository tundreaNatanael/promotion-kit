// SVG templates for the stat card (1080×1080) and the story (1080×1920).
// Pure string building, so it runs in the Worker and in Node scripts alike.
// SVG has no automatic line wrapping, so text is wrapped here using approximate
// glyph widths for the bundled font, erring on the wide side.

import type { ApprovedStat } from '../types';
import { BRAND, logoMark } from '../brand';

export function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
}

// Approximate advance widths in em, a little wider than Inter's real metrics.
function charEm(ch: string, bold: boolean): number {
  const extra = bold ? 0.03 : 0;
  if (ch === ' ') return 0.27;
  if ("il.,:;!|'’`".includes(ch)) return 0.3 + extra;
  if ('fjrtI()[]{}"“”-'.includes(ch)) return 0.4 + extra;
  if ('mwMW'.includes(ch)) return 0.9 + extra;
  if (/[0-9]/.test(ch)) return 0.64 + extra;
  if (/[A-Z]/.test(ch)) return 0.72 + extra;
  if (/\p{Extended_Pictographic}/u.test(ch)) return 1.2;
  return 0.55 + extra;
}

export function measure(text: string, size: number, bold = false): number {
  let em = 0;
  for (const ch of text) em += charEm(ch, bold);
  return em * size;
}

/** Greedy word wrap. Words wider than the line are split. */
export function wrap(text: string, size: number, maxWidth: number, bold = false): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\n+/)) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate, size, bold) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      if (measure(word, size, bold) <= maxWidth) {
        line = word;
      } else {
        // Hard-split a very long word (a URL, say).
        let chunk = '';
        for (const ch of word) {
          if (measure(chunk + ch, size, bold) > maxWidth) {
            lines.push(chunk);
            chunk = '';
          }
          chunk += ch;
        }
        line = chunk;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

interface FitOptions {
  maxWidth: number;
  maxLines: number;
  maxSize: number;
  minSize: number;
  bold?: boolean;
}

/** Largest font size (stepping down) at which the text fits; truncates at the minimum. */
export function fit(text: string, o: FitOptions): { size: number; lines: string[] } {
  for (let size = o.maxSize; size >= o.minSize; size -= 2) {
    const lines = wrap(text, size, o.maxWidth, o.bold);
    if (lines.length <= o.maxLines) return { size, lines };
  }
  const lines = wrap(text, o.minSize, o.maxWidth, o.bold).slice(0, o.maxLines);
  if (lines.length) lines[lines.length - 1] = `${lines[lines.length - 1].replace(/\s*\S*$/, '')}…`;
  return { size: o.minSize, lines };
}

interface TextBlock {
  lines: string[];
  size: number;
  weight: number;
  fill: string;
  lineHeight: number;
}

/** Render lines starting at top y; returns the SVG and the y below the block. */
function textBlock(b: TextBlock, x: number, top: number, anchor: 'start' | 'middle' = 'start'): { svg: string; bottom: number } {
  const step = b.size * b.lineHeight;
  const svg = b.lines
    .map((line, i) => {
      const baseline = top + b.size * 0.92 + i * step;
      return `<text x="${x}" y="${baseline.toFixed(1)}" font-family="${BRAND.fontFamily}" font-size="${b.size}" font-weight="${b.weight}" fill="${b.fill}" text-anchor="${anchor}">${escapeXml(line)}</text>`;
    })
    .join('\n');
  return { svg, bottom: top + b.lines.length * step };
}

function brandHeader(x: number, y: number, size: number): string {
  const { onPrimary } = BRAND.colors;
  return `${logoMark(x, y, size)}
  <text x="${x + size + 20}" y="${y + size * 0.66}" font-family="${BRAND.fontFamily}" font-size="${Math.round(size * 0.5)}" font-weight="700" fill="${onPrimary}">${escapeXml(BRAND.name)}</text>`;
}

function sourceLine(stat: ApprovedStat): string {
  let host = '';
  if (stat.source_url) {
    try {
      host = new URL(stat.source_url).hostname.replace(/^www\./, '');
    } catch {
      host = '';
    }
  }
  return `Source: ${stat.source_title.trim()}${host ? ` · ${host}` : ''}`;
}

const svgOpen = (w: number, h: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;

export interface StatCardInput {
  headline: string;
  stat: ApprovedStat;
}

export function statCardSvg({ headline, stat }: StatCardInput): string {
  const W = 1080;
  const H = 1080;
  const M = 80;
  const width = W - 2 * M;
  const { primary, primaryDark, accent, onPrimary, onPrimaryMuted } = BRAND.colors;

  const parts: string[] = [];
  let y = 210;

  if (headline.trim()) {
    const h = fit(headline.trim(), { maxWidth: width, maxLines: 2, maxSize: 58, minSize: 40, bold: true });
    const block = textBlock({ ...h, weight: 700, fill: accent, lineHeight: 1.15 }, M, y);
    parts.push(block.svg);
    y = block.bottom + 24;
  }

  const v = fit(stat.value.trim(), { maxWidth: width, maxLines: 2, maxSize: 190, minSize: 90, bold: true });
  const value = textBlock({ ...v, weight: 800, fill: onPrimary, lineHeight: 1.0 }, M - 4, y);
  parts.push(value.svg);
  y = value.bottom + 36;

  // Source sits at the bottom; the claim fills what is left above it.
  const src = fit(sourceLine(stat), { maxWidth: width, maxLines: 2, maxSize: 26, minSize: 22 });
  const srcHeight = src.lines.length * src.size * 1.3;
  const srcTop = H - M - srcHeight;
  const claimRoom = srcTop - 40 - y;
  let claimFit = fit(stat.claim.trim(), { maxWidth: width, maxLines: 6, maxSize: 42, minSize: 28 });
  while (claimFit.lines.length * claimFit.size * 1.3 > claimRoom && claimFit.lines.length > 1) {
    claimFit = fit(stat.claim.trim(), { maxWidth: width, maxLines: claimFit.lines.length - 1, maxSize: claimFit.size, minSize: 24 });
  }
  parts.push(textBlock({ ...claimFit, weight: 400, fill: onPrimary, lineHeight: 1.3 }, M, y).svg);

  parts.push(`<rect x="${M}" y="${srcTop - 24}" width="96" height="6" rx="3" fill="${accent}"/>`);
  parts.push(textBlock({ ...src, weight: 400, fill: onPrimaryMuted, lineHeight: 1.3 }, M, srcTop).svg);

  return `${svgOpen(W, H)}
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${primary}"/>
      <stop offset="1" stop-color="${primaryDark}"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <circle cx="${W - 40}" cy="40" r="240" fill="${accent}" opacity="0.12"/>
  ${brandHeader(M, M - 10, 64)}
  ${parts.join('\n')}
</svg>`;
}

export interface StoryInput {
  hook: string;
  body: string;
  callToAction: string;
  stat: ApprovedStat | null;
  /** Shown under the button, e.g. the campaign site's host name. */
  linkLabel: string | null;
}

export function storySvg({ hook, body, callToAction, stat, linkLabel }: StoryInput): string {
  const W = 1080;
  const H = 1920;
  const M = 90;
  const width = W - 2 * M;
  const { primary, primaryDark, accent, onPrimary, onPrimaryMuted } = BRAND.colors;

  // Keep clear of the top and bottom bands where story apps draw their own UI.
  const parts: string[] = [];
  let y = 380;

  if (hook.trim()) {
    const h = fit(hook.trim(), { maxWidth: width, maxLines: 4, maxSize: 96, minSize: 60, bold: true });
    const block = textBlock({ ...h, weight: 800, fill: onPrimary, lineHeight: 1.1 }, M, y);
    parts.push(block.svg);
    y = block.bottom + 70;
  }

  if (stat) {
    parts.push(`<rect x="${M}" y="${y}" width="120" height="8" rx="4" fill="${accent}"/>`);
    y += 50;
    const v = fit(stat.value.trim(), { maxWidth: width, maxLines: 2, maxSize: 200, minSize: 100, bold: true });
    const value = textBlock({ ...v, weight: 800, fill: accent, lineHeight: 1.0 }, M - 4, y);
    parts.push(value.svg);
    y = value.bottom + 30;
    const c = fit(stat.claim.trim(), { maxWidth: width, maxLines: 6, maxSize: 46, minSize: 32 });
    const claim = textBlock({ ...c, weight: 400, fill: onPrimary, lineHeight: 1.3 }, M, y);
    parts.push(claim.svg);
    y = claim.bottom + 16;
    const s = fit(sourceLine(stat), { maxWidth: width, maxLines: 2, maxSize: 28, minSize: 24 });
    const src = textBlock({ ...s, weight: 400, fill: onPrimaryMuted, lineHeight: 1.3 }, M, y);
    parts.push(src.svg);
    y = src.bottom + 60;
  }

  const buttonTop = H - 360;
  if (body.trim()) {
    const room = buttonTop - 60 - y;
    let b = fit(body.trim(), { maxWidth: width, maxLines: 6, maxSize: 50, minSize: 34 });
    while (b.lines.length * b.size * 1.35 > room && b.lines.length > 1) {
      b = fit(body.trim(), { maxWidth: width, maxLines: b.lines.length - 1, maxSize: b.size, minSize: 30 });
    }
    parts.push(textBlock({ ...b, weight: 400, fill: onPrimary, lineHeight: 1.35 }, M, y).svg);
  }

  if (callToAction.trim()) {
    const cta = fit(callToAction.trim(), { maxWidth: width - 120, maxLines: 1, maxSize: 46, minSize: 32, bold: true });
    const buttonWidth = Math.min(width, measure(cta.lines[0] ?? '', cta.size, true) + 120);
    const bx = (W - buttonWidth) / 2;
    parts.push(`<rect x="${bx}" y="${buttonTop}" width="${buttonWidth}" height="120" rx="60" fill="${accent}"/>`);
    parts.push(textBlock({ ...cta, weight: 700, fill: primaryDark, lineHeight: 1 }, W / 2, buttonTop + 60 - cta.size * 0.5, 'middle').svg);
  }
  if (linkLabel) {
    const l = fit(linkLabel, { maxWidth: width, maxLines: 1, maxSize: 32, minSize: 24 });
    parts.push(textBlock({ ...l, weight: 400, fill: onPrimaryMuted, lineHeight: 1 }, W / 2, buttonTop + 150, 'middle').svg);
  }

  return `${svgOpen(W, H)}
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${primary}"/>
      <stop offset="1" stop-color="${primaryDark}"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <circle cx="${W}" cy="260" r="320" fill="${accent}" opacity="0.10"/>
  ${brandHeader(M, 200, 72)}
  ${parts.join('\n')}
</svg>`;
}
