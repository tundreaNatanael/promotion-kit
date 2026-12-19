// API client and the shapes the API returns.

import type { FormatKey, ItemBody, ItemFlag, KitStatus, Section } from '../worker/types';

export type { FormatKey, ItemBody, ItemFlag, KitStatus, Section };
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

export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
    headers: opts.body === undefined ? {} : { 'content-type': 'application/json' },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    credentials: 'same-origin',
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status}).`);
  return data as T;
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

export interface KitView {
  kit: Kit;
  sections: { section: Section; items: Item[] }[];
  flagged: number;
  total: number;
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
  unapproved_number: "Contains a number that isn't in an approved statistic.",
  error: 'Something went wrong making this item.',
};

export const isSample = (text: string) => text.includes('[SAMPLE]');
