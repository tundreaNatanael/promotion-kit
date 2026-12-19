import type { ReactNode } from 'react';

// [SAMPLE] Placeholder brand mark until the hospice's logo arrives (same as worker/brand.ts).
export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="32" fill="var(--gold)" />
      <path
        d="M32 47s-13-8-16.4-16.2C13.4 25.4 16.5 19 22.4 19c3.6 0 6.1 2 7.9 4.6C32.1 21 34.6 19 38.2 19c5.9 0 9 6.4 6.8 11.8C41.6 39 32 47 32 47z"
        fill="var(--plum-dark)"
      />
    </svg>
  );
}

export const BRAND_NAME = '[SAMPLE] Hospice';

export function SampleBanner({ children }: { children?: ReactNode }) {
  return (
    <div className="sample-banner" role="note">
      <strong>Sample data.</strong>{' '}
      {children ?? 'The text and figures here are placeholders for testing. None of the numbers are real statistics.'}
    </div>
  );
}
