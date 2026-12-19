// Brand used by the image templates and the web app.
// [SAMPLE] The hospice's logo, colours and font have not arrived yet. Swap these
// values (and the font files imported in worker/images/render.ts) when they do.

export const BRAND = {
  /** Shown next to the logo mark. */
  name: '[SAMPLE] Hospice',
  colors: {
    primary: '#4B2C6F',
    primaryDark: '#2A1842',
    accent: '#F4B740',
    onPrimary: '#FFFFFF',
    onPrimaryMuted: '#D8CBE6',
  },
  /** Family name inside the bundled TTF files. */
  fontFamily: 'Inter',
} as const;

/**
 * Placeholder logo mark: a heart in a circle. Replace with the hospice's logo as
 * SVG markup. Drawn in a 64×64 box with its top-left corner at (x, y).
 */
export function logoMark(x: number, y: number, size = 64): string {
  const s = size / 64;
  const { accent, primaryDark } = BRAND.colors;
  return `<g transform="translate(${x} ${y}) scale(${s})">
    <circle cx="32" cy="32" r="32" fill="${accent}"/>
    <path d="M32 47s-13-8-16.4-16.2C13.4 25.4 16.5 19 22.4 19c3.6 0 6.1 2 7.9 4.6C32.1 21 34.6 19 38.2 19c5.9 0 9 6.4 6.8 11.8C41.6 39 32 47 32 47z" fill="${primaryDark}"/>
  </g>`;
}
