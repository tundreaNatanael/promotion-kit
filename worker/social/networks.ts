// The networks a member can connect, and what each accepts when we post for them.
// Pure logic only (no Cloudflare runtime imports): the React app and the tests load it too.

import { mediaFor, NETWORK_SPEC, type CampaignPost, type MediaType, type Network, type PostMedia } from '../posts';

export const SOCIAL_NETWORKS = ['facebook', 'instagram', 'x', 'threads'] as const satisfies readonly Network[];
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

export const isSocialNetwork = (value: string): value is SocialNetwork => (SOCIAL_NETWORKS as readonly string[]).includes(value);

export interface SocialSpec {
  label: string;
  /** What a member connects: shown on the Accounts page. */
  what: string;
  /** File extensions the network takes from us, by media type. */
  formats: Record<MediaType, readonly string[]>;
}

// Formats follow what ClearView Social posts in production (luster: config.yml
// `instagram.images.formats`, and the Threads and X posting code).
export const SOCIAL_SPEC: Record<SocialNetwork, SocialSpec> = {
  facebook: {
    label: 'Facebook',
    what: 'A Facebook Page you manage. Facebook does not let apps post to personal profiles.',
    formats: { image: ['png', 'jpg', 'gif'], video: ['mp4', 'mov', 'webm'] },
  },
  instagram: {
    label: 'Instagram',
    what: 'An Instagram professional account (Business or Creator) linked to a Facebook Page you manage.',
    formats: { image: ['png', 'jpg'], video: ['mp4', 'mov'] },
  },
  x: {
    label: 'X',
    what: 'Your X account.',
    formats: { image: ['png', 'jpg', 'webp', 'gif'], video: ['mp4', 'mov'] },
  },
  threads: {
    label: 'Threads',
    what: 'Your Threads profile.',
    formats: { image: ['png', 'jpg'], video: ['mp4', 'mov'] },
  },
};

/** Instagram refuses pictures outside these width/height ratios (luster config.yml, CSPD-2706). */
export const INSTAGRAM_ASPECT = { min: 0.5, max: 1.95 };

export const extensionOf = (url: string): string => (/\.(\w+)(?:[?#]|$)/.exec(url)?.[1] ?? '').toLowerCase().replace('jpeg', 'jpg');

/** What one network of a share will publish. */
export interface ShareTarget {
  network: SocialNetwork;
  text: string;
  /** The image or video to attach, as stored (/media/...), or null. */
  media: PostMedia | null;
  /** The post's link, for networks that build a link card from it. */
  link: string | null;
  /** Why this network can't take the post as it is, or null when it can. */
  problem: string | null;
}

/**
 * Decide what goes to each network for one click on "Share everywhere": every network
 * the post is written for that the member has connected (and picked, when they picked).
 * The text and image or video are the builder's for that network. Instagram can't post
 * text alone, so it takes the linked page's picture when the post has no upload of its
 * own, as the builder's preview shows.
 */
export function planShare(post: CampaignPost, connected: readonly SocialNetwork[], picked?: readonly SocialNetwork[]): ShareTarget[] {
  return post.networks.flatMap((network) => {
    if (!isSocialNetwork(network) || !connected.includes(network)) return [];
    if (picked && !picked.includes(network)) return [];
    const text = (post.per_network ? (post.captions[network] ?? post.caption) : post.caption).trim();
    let media = mediaFor(post, network);
    if (!media && network === 'instagram' && post.link?.image) media = { url: post.link.image, type: 'image' };
    const target: ShareTarget = { network, text, media, link: post.link?.url ?? null, problem: null };
    target.problem = targetProblem(target);
    return [target];
  });
}

/** Check a target against the network's rules before anything is sent. */
export function targetProblem(t: Pick<ShareTarget, 'network' | 'text' | 'media'>): string | null {
  const spec = SOCIAL_SPEC[t.network];
  if (!t.text && !t.media) return `Nothing to post on ${spec.label}: the post has no text and no image or video.`;
  if (t.network === 'instagram' && !t.media) return 'Instagram posts need an image or a video.';
  if (t.media) {
    const ext = extensionOf(t.media.url);
    const allowed = spec.formats[t.media.type];
    if (!allowed.includes(ext)) {
      const list = allowed.map((e) => e.toUpperCase()).join(', ').replace(/, (\w+)$/, ' or $1');
      return `${spec.label} takes ${list} ${t.media.type === 'image' ? 'images' : 'videos'}, and this one is ${ext ? ext.toUpperCase() : 'another format'}.`;
    }
  }
  const limit = NETWORK_SPEC[t.network].limit;
  if (t.network !== 'x' && [...t.text].length > limit) return `The text is longer than ${spec.label} allows (${limit.toLocaleString('en')} characters).`;
  return null;
}

/** The Threads limit is 500 characters, counted in code points (luster threads/index.js, CSPD-2700). */
export const THREADS_TEXT_MAX = 500;

/**
 * Cut a text to what Threads accepts, at a word, with an ellipsis. The builder already
 * keeps posts within the limit; this guards what reaches the API anyway.
 */
export function threadsText(text: string): string {
  const symbols = [...text];
  if (symbols.length <= THREADS_TEXT_MAX) return text;
  const kept = symbols.slice(0, THREADS_TEXT_MAX - 1).join('');
  const atWord = kept.replace(/,?\s+\S*$/, '');
  return `${atWord.length > kept.length * 0.6 ? atWord : kept}\u2026`;
}

/** A share's outcome from its targets' outcomes. */
export function shareStatus(statuses: readonly string[]): 'running' | 'done' | 'partial' | 'failed' {
  if (statuses.some((s) => s === 'pending' || s === 'posting')) return 'running';
  const posted = statuses.filter((s) => s === 'posted').length;
  if (posted === statuses.length) return 'done';
  return posted ? 'partial' : 'failed';
}
