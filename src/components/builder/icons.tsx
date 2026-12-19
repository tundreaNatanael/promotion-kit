// Small icons for the post builder: line icons for controls and the mock
// networks' action bars, and a simple mark for each network.

import { useId, type ReactNode } from 'react';
import type { Network } from '../../../worker/posts';

const PATHS = {
  heart: <path d="M12 20.5s-7.5-4.6-9.3-9.4C1.4 7.6 3.6 4.5 6.9 4.5c2 0 3.7 1 5.1 2.9 1.4-1.9 3.1-2.9 5.1-2.9 3.3 0 5.5 3.1 4.2 6.6-1.8 4.8-9.3 9.4-9.3 9.4z" />,
  comment: <path d="M20.5 11.5a8.3 8.3 0 0 1-12.2 7.3L3.5 20.5l1.6-4.6a8.3 8.3 0 1 1 15.4-4.4z" />,
  repost: (
    <>
      <path d="M17 2.5l3.5 3.5-3.5 3.5" />
      <path d="M3.5 11.5V10a4 4 0 0 1 4-4h13" />
      <path d="M7 21.5L3.5 18 7 14.5" />
      <path d="M20.5 12.5V14a4 4 0 0 1-4 4h-13" />
    </>
  ),
  send: (
    <>
      <path d="M21 3L10.5 13.5" />
      <path d="M21 3l-6.5 18-4-7.5L3 9.5 21 3z" />
    </>
  ),
  bookmark: <path d="M6.5 3.5h11v17l-5.5-4-5.5 4z" />,
  thumb: (
    <>
      <path d="M7.5 10.5v10h-4v-10z" />
      <path d="M7.5 10.5l4-7.5a2.2 2.2 0 0 1 2.2 2.2v4.3h4.9a2 2 0 0 1 2 2.4l-1.3 6.9a2 2 0 0 1-2 1.7H7.5" />
    </>
  ),
  share: <path d="M13.5 5l7.5 7-7.5 7v-4.2c-5 0-8 1.3-10 4.7 0-6 3-10 10-10.5V5z" />,
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3c2.6 2.5 3.9 5.5 3.9 9s-1.3 6.5-3.9 9c-2.6-2.5-3.9-5.5-3.9-9S9.4 5.5 12 3z" />
    </>
  ),
  chart: (
    <>
      <path d="M5 20v-8" />
      <path d="M12 20V5" />
      <path d="M19 20v-11" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1.2" fill="currentColor" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
      <circle cx="19" cy="12" r="1.2" fill="currentColor" />
    </>
  ),
  link: (
    <>
      <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3.3-3.3a4.5 4.5 0 0 0-6.4-6.4L12 5.6" />
      <path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3.3 3.3a4.5 4.5 0 0 0 6.4 6.4L12 18.4" />
    </>
  ),
  up: <path d="M12 19V5M5.5 11.5L12 5l6.5 6.5" />,
  down: <path d="M12 5v14M5.5 12.5L12 19l6.5-6.5" />,
  copy: (
    <>
      <rect x="8.5" y="8.5" width="12" height="12" rx="2" />
      <path d="M15.5 8.5v-3a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3" />
    </>
  ),
  trash: (
    <>
      <path d="M4 6.5h16" />
      <path d="M9 6.5V4h6v2.5" />
      <path d="M6 6.5l1 14h10l1-14" />
    </>
  ),
  chevron: <path d="M6 9l6 6 6-6" />,
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="M20.5 15.5l-4.5-4.5-8 8.5" />
    </>
  ),
  check: <path d="M4.5 12.5l5 5 10-11" />,
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  grip: (
    <>
      <circle cx="9" cy="6" r="1.3" fill="currentColor" />
      <circle cx="15" cy="6" r="1.3" fill="currentColor" />
      <circle cx="9" cy="12" r="1.3" fill="currentColor" />
      <circle cx="15" cy="12" r="1.3" fill="currentColor" />
      <circle cx="9" cy="18" r="1.3" fill="currentColor" />
      <circle cx="15" cy="18" r="1.3" fill="currentColor" />
    </>
  ),
  // Every network at once
  layers: (
    <>
      <path d="M12 3.5l9 5-9 5-9-5z" />
      <path d="M3 12.5l9 5 9-5" />
      <path d="M3 16.5l9 5 9-5" />
    </>
  ),
  // One post split into several
  split: (
    <>
      <rect x="3.5" y="4" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="4" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="14" width="7" height="6.5" rx="1.5" />
      <rect x="13.5" y="14" width="7" height="6.5" rx="1.5" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 12a8 8 0 1 1-2.6-5.9" />
      <path d="M20.5 4v4.5H16" />
    </>
  ),
  // A stack of pictures: the kit's images
  images: (
    <>
      <rect x="7" y="7" width="13.5" height="13.5" rx="2" />
      <path d="M20.5 16.5l-3.5-3.5-6 7.5" />
      <path d="M16.5 4.5v-.5a1 1 0 0 0-1-1H4.5a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1H5" />
    </>
  ),
  warning: (
    <>
      <path d="M12 4l9 16H3z" />
      <path d="M12 10v4.5" />
      <circle cx="12" cy="17.3" r="0.6" fill="currentColor" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}

/** A small mark for each network, in its colour. */
export function NetworkIcon({ network, size = 20 }: { network: Network; size?: number }) {
  const gradient = useId();
  const box = { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false } as const;
  switch (network) {
    case 'linkedin':
      return (
        <svg {...box}>
          <rect width="24" height="24" rx="5" fill="#0a66c2" />
          <path
            fill="#fff"
            d="M6.2 9.6h2.6V18H6.2zM7.5 5.4a1.55 1.55 0 1 1 0 3.1 1.55 1.55 0 0 1 0-3.1zM10.6 9.6h2.5v1.2c.5-.9 1.5-1.4 2.7-1.4 2.3 0 3 1.5 3 3.7V18h-2.6v-4.4c0-1.1-.3-1.9-1.3-1.9-1.1 0-1.7.8-1.7 1.9V18h-2.6z"
          />
        </svg>
      );
    case 'facebook':
      return (
        <svg {...box}>
          <circle cx="12" cy="12" r="12" fill="#1877f2" />
          <path
            fill="#fff"
            d="M13.4 20.5v-7.1h2.2l.4-2.7h-2.6V9c0-.8.3-1.4 1.5-1.4h1.2V5.2c-.5-.1-1.2-.2-1.9-.2-2.1 0-3.5 1.3-3.5 3.6v2.1H8.5v2.7h2.2v7.1z"
          />
        </svg>
      );
    case 'x':
      return (
        <svg {...box}>
          <rect width="24" height="24" rx="5" fill="#0f1419" />
          <path d="M7 6.5l10 11M17 6.5l-10 11" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );
    case 'instagram':
      return (
        <svg {...box}>
          <defs>
            <linearGradient id={gradient} x1="0" y1="1" x2="1" y2="0">
              <stop offset="0" stopColor="#feda75" />
              <stop offset="0.35" stopColor="#fa7e1e" />
              <stop offset="0.6" stopColor="#d62976" />
              <stop offset="1" stopColor="#4f5bd5" />
            </linearGradient>
          </defs>
          <rect width="24" height="24" rx="6" fill={`url(#${gradient})`} />
          <rect x="5.5" y="5.5" width="13" height="13" rx="4" fill="none" stroke="#fff" strokeWidth="1.7" />
          <circle cx="12" cy="12" r="3.1" fill="none" stroke="#fff" strokeWidth="1.7" />
          <circle cx="15.9" cy="8.1" r="1" fill="#fff" />
        </svg>
      );
    case 'threads':
      return (
        <svg {...box}>
          <circle cx="12" cy="12" r="12" fill="#101010" />
          <path
            d="M15.8 10.3c-.300-1.9-1.6-3-3.7-3-2.5 0-4 1.8-4 4.7s1.5 4.7 4 4.7c2 0 3.4-1 3.4-2.5 0-1.3-1-2.1-2.7-2.1-1.4 0-2.3.6-2.3 1.5"
            fill="none"
            stroke="#fff"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}
