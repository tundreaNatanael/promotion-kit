// Offline stand-in for the four networks (FAKE_SOCIAL=true, local testing only).
// Connecting goes through a sample consent page instead of the network's; posting
// checks the same rules, waits a moment, and returns a sample id instead of calling out.
// Put [FAIL] in a post's text to watch a network refuse it.

import type { MetaPage } from './meta';
import { SOCIAL_SPEC, type SocialNetwork } from './networks';
import { NetworkError, sleep, type AccountProfile, type PublishInput, type Published, type TokenData } from './http';

export const isFakeSocial = (env: Pick<Env, 'FAKE_SOCIAL'>) => env.FAKE_SOCIAL === 'true';

export const FAKE_PAGES: MetaPage[] = [
  {
    id: '100000000000001',
    name: '[SAMPLE] Friends of the Hospice',
    picture: null,
    token: 'fake-page-token-1',
    instagram: { id: '17800000000000001', username: 'sample_friends_of_hospice', name: '[SAMPLE] Friends of the Hospice', picture: null },
  },
  { id: '100000000000002', name: '[SAMPLE] Riverside Fun Run', picture: null, token: 'fake-page-token-2', instagram: null },
];

export function fakeProfile(network: 'x' | 'threads'): AccountProfile {
  const handle = network === 'x' ? 'sample_supporter' : 'sample.supporter';
  return {
    external_id: network === 'x' ? '1800000000000000001' : '25000000000000001',
    name: '[SAMPLE] Supporter',
    handle,
    avatar_url: null,
    profile_url: null,
  };
}

export const fakeToken = (network: SocialNetwork): TokenData => ({
  access_token: `fake-${network}-token`,
  refresh_token: network === 'x' ? 'fake-x-refresh' : undefined,
  expires_at: network === 'x' ? Math.floor(Date.now() / 1000) + 7200 : network === 'threads' ? Math.floor(Date.now() / 1000) + 60 * 86400 : undefined,
});

export async function fakePublish(network: SocialNetwork, input: PublishInput): Promise<Published> {
  await sleep(network === 'instagram' || input.media?.type === 'video' ? 2500 : 900 + Math.random() * 900);
  if (input.text.includes('[FAIL]')) throw new NetworkError(`[SAMPLE] ${SOCIAL_SPEC[network].label} refused this post because its text contains [FAIL].`);
  if (network === 'instagram' && !input.media) throw new NetworkError('Instagram posts need an image or a video.');
  return { id: `sample-${network}-${crypto.randomUUID().slice(0, 8)}`, url: null };
}
