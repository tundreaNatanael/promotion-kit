// API client and the shapes the API returns.

import type { CampaignPost, Network, PostMedia } from '../worker/posts';
import { STATISTICS_ENABLED, type FormatKey, type ItemBody, type ItemFlag, type KitStatus, type Section } from '../worker/types';

export type { CampaignPost, FormatKey, ItemBody, ItemFlag, KitStatus, Network, PostMedia, Section };
export { STATISTICS_ENABLED };
export type {
  EmailBlurbBody,
  SocialPostBody,
  StatCardBody,
  StoryBody,
  TalkingPointsBody,
} from '../worker/types';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function send<T>(path: string, init: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, { ...init, credentials: 'same-origin' });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status}).`);
  return data as T;
}

export function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  return send<T>(path, {
    method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
    headers: opts.body === undefined ? {} : { 'content-type': 'application/json' },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}

/** Send a file as the request body; its type tells the server what it is. */
export function apiUpload<T>(path: string, file: Blob): Promise<T> {
  return send<T>(path, { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file });
}

export interface Admin {
  id: number;
  email: string;
  name: string | null;
}

export interface Campaign {
  id: number;
  name: string;
  message: string;
  landing_url: string | null;
  starts_on: string | null;
  ends_on: string | null;
}

export interface CampaignSummary {
  id: number;
  name: string;
  starts_on: string | null;
  ends_on: string | null;
  kit_id: number | null;
  kit_status: KitStatus | null;
  generation_status: GenerationStatus | null;
  share_code: string | null;
  approved_stats: number;
}

export interface Stat {
  id: number;
  campaign_id: number;
  claim: string;
  value: string;
  source_title: string;
  source_url: string | null;
  approved_by: string | null;
  approved_at: string | null;
}

export type GenerationStatus = 'idle' | 'running' | 'done' | 'failed';

export interface Kit {
  id: number;
  campaign_id: number;
  audience: string;
  status: KitStatus;
  share_code: string;
  generation_status: GenerationStatus;
  generation_error: string | null;
  generated_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
}

export interface Variant {
  id: number;
  text: string;
  position: number;
}

export interface Item {
  id: number;
  kit_id: number;
  section: Section;
  format: FormatKey;
  position: number;
  body: ItemBody;
  stat_ids: number[];
  image_url: string | null;
  flag: ItemFlag | null;
  flag_detail: string | null;
  edited_at: string | null;
  variants: Variant[];
}

/** Posts from the post builder: how many, and how many still need work. */
export interface PostsSummary {
  total: number;
  unfinished: number;
}

export interface KitView {
  kit: Kit;
  sections: { section: Section; items: Item[] }[];
  flagged: number;
  total: number;
  posts: PostsSummary;
}

/** One of the kit's rendered images, offered as a post image. */
export interface KitImage {
  item_id: number;
  image_url: string;
  label: string;
}

export interface BuilderData {
  campaign: Campaign;
  /** The campaign link with UTM tags, or null when the campaign has no landing URL. */
  link: string | null;
  /** True while the kit is live: posts can be read but not changed. */
  locked: boolean;
  posts: CampaignPost[];
  kit_images: KitImage[];
}

export interface PublicPost {
  id: number;
  link: { url: string; title: string | null; site: string | null } | null;
  /** `visual`: the image or video for that network (its upload, or the linked page's picture). */
  networks: { network: Network; text: string; visual: PostMedia | null }[];
}

export interface KitDetail extends KitView {
  campaign: Campaign;
  stats: Stat[];
}

export interface PublicItem {
  id: number;
  format: FormatKey;
  body: ItemBody;
  variants: { id: number; text: string }[];
  image_url: string | null;
  sources: { title: string; url: string | null }[];
}

export interface PublicKit {
  campaign: { name: string; message: string; link: string | null };
  audience: string;
  sections: { section: Section; items: PublicItem[] }[];
  posts: PublicPost[];
}

export const FORMAT_LABEL: Record<FormatKey, string> = {
  talking_points: 'Talking points',
  stat_card: 'Stat card',
  social_post: 'Social post',
  story: 'Story',
  email_blurb: 'Email blurb',
};

export const FLAG_LABEL: Record<ItemFlag, string> = {
  refused: 'Claude declined to write this. Write it by hand.',
  cut_off: "Claude's reply was cut off. Write or finish it by hand.",
  invalid_output: "This item is incomplete or didn't fit the format.",
  unapproved_number: STATISTICS_ENABLED
    ? "Contains a number that isn't in an approved statistic."
    : 'Claude wrote a number here, which it is told not to do. Check it, then save the item to clear this.',
  error: 'Something went wrong making this item.',
};

export const isSample = (text: string) => text.includes('[SAMPLE]');

// --- Members, their accounts and shares --------------------------------------------

export { SOCIAL_NETWORKS, SOCIAL_SPEC, type SocialNetwork } from '../worker/social/networks';
import type { SocialNetwork } from '../worker/social/networks';

export interface Member {
  id: number;
  email: string;
  name: string;
}

export interface SocialAccount {
  id: number;
  network: SocialNetwork;
  external_id: string;
  name: string;
  handle: string | null;
  avatar_url: string | null;
  profile_url: string | null;
  token_expires_at: string | null;
  status: 'connected' | 'reauth_required';
  status_detail: string | null;
  connected_at: string;
  updated_at: string;
}

export interface AccountsData {
  accounts: SocialAccount[];
  /** Networks this site has app credentials for (all of them in offline mode). */
  available: Record<SocialNetwork, boolean>;
  sample_networks: boolean;
  callback_base: string;
}

export type TargetStatus = 'pending' | 'posting' | 'posted' | 'failed';
export type ShareStatus = 'running' | 'done' | 'partial' | 'failed';

export interface ShareTarget {
  id: number;
  network: SocialNetwork;
  account_name: string | null;
  status: TargetStatus;
  url: string | null;
  error: string | null;
  text: string;
  media_url: string | null;
  media_type: 'image' | 'video' | null;
}

export interface Share {
  id: number;
  member_id: number;
  post_id: number | null;
  campaign_id: number | null;
  campaign_name: string | null;
  status: ShareStatus;
  created_at: string;
  finished_at: string | null;
  targets: ShareTarget[];
}

export interface MemberPost {
  id: number;
  campaign: { id: number; name: string };
  link: { url: string; title: string | null; site: string | null; image: string | null } | null;
  networks: { network: Network; text: string; visual: PostMedia | null }[];
  /** What one click sends now: the member's connected networks this post is written for. */
  plan: { network: SocialNetwork; problem: string | null }[];
  last_share: Share | null;
}

export interface PendingChoice {
  network: 'facebook' | 'instagram';
  options: {
    id: string;
    page: { id: string; name: string; picture: string | null };
    instagram: { id: string; username: string; picture: string | null } | null;
  }[];
}

// --- People (admin CRM) --------------------------------------------------------------

export interface PersonSummary {
  id: number;
  name: string;
  email: string;
  tags: string[];
  has_notes: boolean;
  disabled_at: string | null;
  last_login_at: string | null;
  last_seen_at: string | null;
  created_at: string;
  accounts: { network: SocialNetwork; status: SocialAccount['status']; name: string; handle: string | null }[];
  shares: number;
  posts_published: number;
  posts_failed: number;
  last_share_at: string | null;
}

export interface PeopleData {
  people: PersonSummary[];
  summary: { total: number; connected: number; joined_30d: number; shares_30d: number; published_30d: number };
}

export interface PersonDetail {
  person: PersonSummary & { notes: string };
  accounts: SocialAccount[];
  shares: Share[];
}

/** "3 Dec 2026", or "3 Dec 2026, 14:05" with the time. */
export function formatDate(iso: string | null, withTime = false): string {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) });
}

/** "just now", "5 min ago", "3 days ago", or the date. */
export function timeAgo(iso: string | null): string {
  if (!iso) return '';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 30 * 86400) return `${Math.floor(s / 86400)} day${Math.floor(s / 86400) === 1 ? '' : 's'} ago`;
  return formatDate(iso);
}
