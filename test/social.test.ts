import { describe, expect, it } from 'vitest';
import type { CampaignPost } from '../worker/posts';
import { seal, unseal } from '../worker/social/crypto';
import { imageSize } from '../worker/social/image-size';
import { extensionOf, planShare, shareStatus, targetProblem, THREADS_TEXT_MAX, threadsText } from '../worker/social/networks';

const post = (over: Partial<CampaignPost> = {}): CampaignPost => ({
  id: 1,
  campaign_id: 1,
  position: 0,
  updated_at: '2026-12-19T00:00:00Z',
  networks: ['linkedin', 'facebook', 'x', 'instagram', 'threads'],
  per_network: false,
  caption: '[SAMPLE] Care at home matters. https://example.org/tba',
  captions: {},
  media: null,
  medias: {},
  link: null,
  ...over,
});

const ALL = ['facebook', 'instagram', 'x', 'threads'] as const;

describe('planShare', () => {
  it('sends to the networks the post is written for and the member connected, never LinkedIn', () => {
    const targets = planShare(post({ networks: ['linkedin', 'x', 'threads'] }), ['facebook', 'x', 'threads']);
    expect(targets.map((t) => t.network)).toEqual(['x', 'threads']);
  });

  it('keeps to the networks the member picked', () => {
    const targets = planShare(post(), ALL, ['threads']);
    expect(targets.map((t) => t.network)).toEqual(['threads']);
  });

  it("uses each network's own text and image when the post is customised", () => {
    const p = post({
      per_network: true,
      captions: { x: 'Short for X' },
      media: { url: '/media/posts/1/1-a.png', type: 'image' },
      medias: { threads: null, facebook: { url: '/media/posts/1/1-facebook-b.jpg', type: 'image' } },
    });
    const byNetwork = Object.fromEntries(planShare(p, ALL).map((t) => [t.network, t]));
    expect(byNetwork.x.text).toBe('Short for X');
    expect(byNetwork.facebook.text).toBe(p.caption);
    expect(byNetwork.facebook.media?.url).toBe('/media/posts/1/1-facebook-b.jpg');
    expect(byNetwork.threads.media).toBeNull();
    expect(byNetwork.instagram.media?.url).toBe('/media/posts/1/1-a.png');
  });

  it("gives Instagram the linked page's picture when the post has no upload", () => {
    const p = post({ link: { url: 'https://example.org/tba', title: null, description: null, image: '/media/posts/1/1-link-c.jpg', site: null } });
    const [ig] = planShare(p, ['instagram']);
    expect(ig.media).toEqual({ url: '/media/posts/1/1-link-c.jpg', type: 'image' });
    expect(ig.problem).toBeNull();
    // The other networks build their own link card.
    expect(planShare(p, ['facebook'])[0].media).toBeNull();
    expect(planShare(p, ['facebook'])[0].link).toBe('https://example.org/tba');
  });

  it('flags Instagram without a picture, and formats a network does not take', () => {
    expect(planShare(post(), ['instagram'])[0].problem).toMatch(/Instagram posts need an image/);
    const webp = post({ media: { url: '/media/posts/1/1-a.webp', type: 'image' } });
    const problems = Object.fromEntries(planShare(webp, ALL).map((t) => [t.network, t.problem]));
    expect(problems.x).toBeNull();
    expect(problems.instagram).toMatch(/PNG or JPG images, and this one is WEBP/);
    expect(problems.threads).toMatch(/WEBP/);
    expect(problems.facebook).toMatch(/WEBP/);
  });

  it('lets Facebook take a WebM video, but not Instagram', () => {
    const webm = post({ media: { url: '/media/posts/1/1-a.webm', type: 'video' } });
    const problems = Object.fromEntries(planShare(webm, ALL).map((t) => [t.network, t.problem]));
    expect(problems.facebook).toBeNull();
    expect(problems.instagram).toMatch(/MP4 or MOV videos/);
  });
});

describe('targetProblem', () => {
  it('needs text or a picture', () => {
    expect(targetProblem({ network: 'x', text: '', media: null })).toMatch(/Nothing to post/);
    expect(targetProblem({ network: 'x', text: 'Hello', media: null })).toBeNull();
  });

  it('checks the length in characters, not UTF-16 units', () => {
    expect(targetProblem({ network: 'threads', text: '😀'.repeat(500), media: null })).toBeNull();
    expect(targetProblem({ network: 'threads', text: 'a'.repeat(501), media: null })).toMatch(/longer than Threads allows/);
  });
});

describe('threadsText', () => {
  it('leaves a text within the limit alone, counting an emoji as one', () => {
    const text = '😀'.repeat(THREADS_TEXT_MAX);
    expect(threadsText(text)).toBe(text);
  });

  it('cuts a long text at a word, with an ellipsis, within the limit', () => {
    const cut = threadsText('word '.repeat(200));
    expect([...cut].length).toBeLessThanOrEqual(THREADS_TEXT_MAX);
    expect(cut.endsWith('word\u2026')).toBe(true);
  });
});

describe('shareStatus', () => {
  it('is running until every network has an outcome', () => {
    expect(shareStatus(['posted', 'posting'])).toBe('running');
    expect(shareStatus(['posted', 'pending'])).toBe('running');
  });
  it('is done, partial or failed from the outcomes', () => {
    expect(shareStatus(['posted', 'posted'])).toBe('done');
    expect(shareStatus(['posted', 'failed'])).toBe('partial');
    expect(shareStatus(['failed', 'failed'])).toBe('failed');
  });
});

describe('extensionOf', () => {
  it('reads the extension, with jpeg as jpg', () => {
    expect(extensionOf('/media/posts/1/1-a.PNG')).toBe('png');
    expect(extensionOf('https://example.org/x.jpeg?v=2')).toBe('jpg');
    expect(extensionOf('/media/none')).toBe('');
  });
});

describe('imageSize', () => {
  it('reads a PNG header', () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(png.buffer);
    view.setUint32(16, 1080);
    view.setUint32(20, 1920);
    expect(imageSize(png)).toEqual({ width: 1080, height: 1920 });
  });

  it('finds the frame of a JPEG after other segments', () => {
    const jpeg = new Uint8Array([
      0xff, 0xd8,
      // APP0, length 16
      0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0),
      // SOF0: length, precision, height 600, width 800
      0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, ...new Array(10).fill(0),
    ]);
    expect(imageSize(jpeg)).toEqual({ width: 800, height: 600 });
  });

  it('gives up on other files', () => {
    expect(imageSize(new TextEncoder().encode('GIF89a and more bytes here'))).toBeNull();
  });
});

describe('token sealing', () => {
  const env = { TOKEN_KEY: btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i))) };

  it('round-trips, with a new IV each time', async () => {
    const token = { access_token: 'abc', refresh_token: 'def', expires_at: 1_900_000_000 };
    const a = await seal(env, token);
    const b = await seal(env, token);
    expect(a).not.toBe(b);
    expect(a).not.toContain('abc');
    expect(await unseal(env, a)).toEqual(token);
  });

  it('refuses a tampered value or another key', async () => {
    const sealed = await seal(env, { access_token: 'abc' });
    const tampered = sealed.slice(0, -2) + (sealed.endsWith('A') ? 'BB' : 'AA');
    await expect(unseal(env, tampered)).rejects.toThrow();
    const other = { TOKEN_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))) };
    await expect(unseal(other, sealed)).rejects.toThrow();
  });

  it('needs a key unless the networks are the offline stand-in', async () => {
    await expect(seal({}, { access_token: 'abc' })).rejects.toThrow(/TOKEN_KEY is not set/);
    await expect(seal({ FAKE_SOCIAL: 'true' }, { access_token: 'abc' })).resolves.toMatch(/^v1\./);
  });
});
