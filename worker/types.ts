// Shared domain types for the Worker. Kept free of Cloudflare runtime imports so
// unit tests can load them under Node.

/**
 * The approved-statistics feature: the statistics panel, stat cards, {{stat:N}}
 * placeholders and the sources shown with them. Switched off for now. While it is
 * off no statistic reaches Claude, the kit or the page, so Claude is told to write
 * no figures at all. Set this to true to bring the whole feature back; the data
 * and the guardrail are untouched.
 */
export const STATISTICS_ENABLED: boolean = false;

export const SECTIONS = ['Arguments', 'Statistics', 'Social posts', 'Stories', 'Email'] as const;
export type Section = (typeof SECTIONS)[number];

export const FORMAT_KEYS = ['talking_points', 'stat_card', 'social_post', 'story', 'email_blurb'] as const;
export type FormatKey = (typeof FORMAT_KEYS)[number];

export const ITEM_FLAGS = ['refused', 'cut_off', 'invalid_output', 'unapproved_number', 'error'] as const;
export type ItemFlag = (typeof ITEM_FLAGS)[number];

export type KitStatus = 'draft' | 'approved' | 'live';
export type Audience = 'general' | 'ambassadors' | 'companies' | 'influencers';

export interface Campaign {
  id: number;
  name: string;
  message: string;
  landing_url: string | null;
  starts_on: string | null;
  ends_on: string | null;
}

/** A statistic the hospice has approved. Its claim is quoted word for word. */
export interface ApprovedStat {
  id: number;
  claim: string;
  value: string;
  source_title: string;
  source_url: string | null;
}

/** Body JSON per format, as stored in kit_items.body. */
export interface TalkingPointsBody {
  points: string[];
}
export interface SocialPostBody {
  hashtags: string[];
}
export interface StatCardBody {
  stat_id: number | null;
  headline: string;
  caption: string;
}
export interface StoryBody {
  stat_id: number | null;
  hook: string;
  body: string;
  call_to_action: string;
}
export interface EmailBlurbBody {
  subject: string;
  body: string;
}

export type ItemBody = TalkingPointsBody | SocialPostBody | StatCardBody | StoryBody | EmailBlurbBody;

/** An item ready to be saved, before it has an id. */
export interface DraftItem {
  section: Section;
  format: FormatKey;
  position: number;
  body: ItemBody;
  statIds: number[];
  /** Caption variants (social posts only). */
  variants: string[];
  flag: ItemFlag | null;
  flagDetail: string | null;
}

export const SECTION_OF: Record<FormatKey, Section> = {
  talking_points: 'Arguments',
  stat_card: 'Statistics',
  social_post: 'Social posts',
  story: 'Stories',
  email_blurb: 'Email',
};
