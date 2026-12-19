import { describe, expect, it } from 'vitest';
import {
  captionFor,
  checkPost,
  countChars,
  findUrls,
  hasOwnMedia,
  mediaFor,
  mediaKind,
  mediaUrls,
  orderNetworks,
  pickCaptions,
  pickMedias,
  postLinkUrl,
  postVisual,
  removeUrl,
  sniffMedia,
  type PostContent,
} from '../worker/posts';

const post = (over: Partial<PostContent> = {}): PostContent => ({
  networks: ['linkedin', 'x'],
  per_network: false,
  caption: '[SAMPLE] Care at home matters.',
  captions: {},
  media: null,
  medias: {},
  link: null,
  ...over,
});

const kinds = (p: PostContent) => checkPost(p).issues.map((i) => `${i.kind}:${i.network ?? '-'}`);

describe('captionFor', () => {
  it('gives every network the shared text when editing in bulk', () => {
    const p = post({ captions: { x: 'ignored' } });
    expect(captionFor(p, 'x')).toBe('[SAMPLE] Care at home matters.');
  });

  it('gives a network its own text when customised, and the shared text otherwise', () => {
    const p = post({ per_network: true, captions: { x: 'Short one.' } });
    expect(captionFor(p, 'x')).toBe('Short one.');
    expect(captionFor(p, 'linkedin')).toBe('[SAMPLE] Care at home matters.');
  });
});

describe('orderNetworks and pickCaptions', () => {
  it('keeps known networks once, in the builder order', () => {
    expect(orderNetworks(['x', 'myspace', 'linkedin', 'x'])).toEqual(['linkedin', 'x']);
  });

  it('drops texts for unknown networks and non-text values', () => {
    expect(pickCaptions({ x: 'a', myspace: 'b', threads: 3 })).toEqual({ x: 'a' });
    expect(pickCaptions(null)).toEqual({});
  });
});

describe('findUrls and postLinkUrl', () => {
  it('finds links and leaves sentence punctuation out of them', () => {
    expect(findUrls('Read https://example.org/a. Then (see https://example.org/b), ok?').map((u) => u.url)).toEqual([
      'https://example.org/a',
      'https://example.org/b',
    ]);
  });

  it('keeps brackets that belong to the address', () => {
    expect(findUrls('https://example.org/wiki/Care_(home)')[0].url).toBe('https://example.org/wiki/Care_(home)');
  });

  it('takes the first link of the shared text in bulk', () => {
    expect(postLinkUrl(post({ caption: 'Go to https://example.org/one and https://example.org/two' }))).toBe('https://example.org/one');
    expect(postLinkUrl(post())).toBeNull();
  });

  it('looks through the networks in order when customised', () => {
    const p = post({ per_network: true, caption: 'No link here.', captions: { x: 'See https://example.org/x' } });
    expect(postLinkUrl(p)).toBe('https://example.org/x');
  });
});

describe('removeUrl', () => {
  const url = 'https://example.org/a';

  it('keeps the text and drops the address', () => {
    expect(removeUrl(`Join us! ${url}`, url)).toBe('Join us!');
    expect(removeUrl(`See ${url} for more`, url)).toBe('See for more');
  });

  it('closes the gap before sentence punctuation', () => {
    expect(removeUrl(`Read ${url}. Then talk.`, url)).toBe('Read. Then talk.');
  });

  it('removes the blank lines an address on its own line leaves', () => {
    expect(removeUrl(`Hello\n\n${url}\n\nBye`, url)).toBe('Hello\n\nBye');
  });

  it('removes every copy and leaves other links alone', () => {
    expect(removeUrl(`a ${url} b ${url}`, url)).toBe('a b');
    expect(removeUrl(`${url} and https://example.org/b`, url)).toBe('and https://example.org/b');
  });

  it('returns a text without the address exactly as it was', () => {
    expect(removeUrl('Two  spaces,\n\n\nand gaps. ', url)).toBe('Two  spaces,\n\n\nand gaps. ');
  });

  it('can leave nothing', () => {
    expect(removeUrl(url, url)).toBe('');
  });

  it('takes out the link a post is about, so the post has no link any more', () => {
    const p = post({ caption: `Care at home matters ${url}` });
    expect(postLinkUrl({ ...p, caption: removeUrl(p.caption, postLinkUrl(p)!) })).toBeNull();
  });
});

describe('countChars', () => {
  it('counts a link as 23 characters on X, whatever its length', () => {
    const text = `Read this: https://example.org/${'a'.repeat(80)}`;
    expect(countChars('x', text)).toBe('Read this: '.length + 23);
    expect(countChars('linkedin', text)).toBe(text.length);
  });
});

describe('checkPost', () => {
  it('passes a post with text for networks that take text alone', () => {
    const r = checkPost(post());
    expect(r.issues).toEqual([]);
    expect(r.texts.map((t) => t.network)).toEqual(['linkedin', 'x']);
  });

  it('asks for a network, and for something to post', () => {
    expect(kinds(post({ networks: [] }))).toEqual(['no_network:-']);
    expect(kinds(post({ caption: '   ' }))).toEqual(['empty:-']);
  });

  it('names the network whose own text is missing', () => {
    expect(kinds(post({ per_network: true, captions: { x: '' } }))).toEqual(['empty:x']);
  });

  it('lets an image or a video stand without text', () => {
    expect(kinds(post({ caption: '', media: { url: '/media/posts/1/2-ab.mp4', type: 'video' } }))).toEqual([]);
  });

  it('flags text over a network limit, for that network only', () => {
    const long = 'a'.repeat(300);
    expect(kinds(post({ caption: long }))).toEqual(['too_long:x']);
    expect(kinds(post({ per_network: true, caption: long, captions: { x: 'Short.' } }))).toEqual([]);
  });

  it('needs a picture for Instagram: an upload or the linked page picture', () => {
    const insta = post({ networks: ['instagram'] });
    expect(kinds(insta)).toEqual(['needs_media:instagram']);
    expect(kinds({ ...insta, media: { url: '/media/posts/1/2-ab.png', type: 'image' } })).toEqual([]);
    const link = { url: 'https://example.org', title: 'T', description: null, site: 'example.org' };
    expect(kinds({ ...insta, link: { ...link, image: null } })).toEqual(['needs_media:instagram']);
    expect(kinds({ ...insta, link: { ...link, image: '/media/posts/1/2-link-ab.jpg' } })).toEqual([]);
  });
});

describe('postVisual', () => {
  it('prefers the upload to the linked page picture', () => {
    const link = { url: 'https://example.org', title: null, description: null, site: null, image: '/media/posts/1/2-link-ab.jpg' };
    const video = { url: '/media/posts/1/2-ab.mp4', type: 'video' as const };
    expect(postVisual(post({ media: video, link }), 'x')).toEqual(video);
    expect(postVisual(post({ link }), 'x')).toEqual({ url: '/media/posts/1/2-link-ab.jpg', type: 'image' });
    expect(postVisual(post(), 'x')).toBeNull();
  });
});

describe('an image or video per network', () => {
  const shared = { url: '/media/posts/1/2-ab.png', type: 'image' as const };
  const own = { url: '/media/posts/1/2-x-cd.png', type: 'image' as const };

  it('gives a network its own file, no file, or the shared one', () => {
    const p = post({ networks: ['linkedin', 'x', 'threads'], per_network: true, media: shared, medias: { x: own, threads: null } });
    expect(mediaFor(p, 'linkedin')).toEqual(shared);
    expect(mediaFor(p, 'x')).toEqual(own);
    expect(mediaFor(p, 'threads')).toBeNull();
    expect([hasOwnMedia(p, 'linkedin'), hasOwnMedia(p, 'x'), hasOwnMedia(p, 'threads')]).toEqual([false, true, true]);
  });

  it('ignores per-network files when editing in bulk', () => {
    const p = post({ media: shared, medias: { x: own } });
    expect(mediaFor(p, 'x')).toEqual(shared);
    expect(hasOwnMedia(p, 'x')).toBe(false);
  });

  it('checks each network against its own file', () => {
    // Instagram's own "none" hides the shared image, so it needs a picture again.
    const insta = post({ networks: ['linkedin', 'instagram'], per_network: true, media: shared, medias: { instagram: null } });
    expect(kinds(insta)).toEqual(['needs_media:instagram']);
    expect(kinds({ ...insta, media: null, medias: { instagram: own } })).toEqual([]);
    // Text is needed only where there is no image or video.
    const p = post({ per_network: true, caption: '', medias: { x: own } });
    expect(kinds(p)).toEqual(['empty:linkedin']);
  });

  it('lists every stored file once', () => {
    expect(mediaUrls(post({ media: shared, medias: { x: own, threads: null } }))).toEqual([shared.url, own.url]);
  });

  it('keeps only well-formed entries of known networks', () => {
    expect(pickMedias({ x: own, threads: null, myspace: own, linkedin: { url: 3, type: 'image' }, facebook: 'nope' })).toEqual({ x: own, threads: null });
    expect(pickMedias(null)).toEqual({});
  });
});

describe('media types', () => {
  const bytes = (...head: number[]) => new Uint8Array([...head, ...new Array(16).fill(0)]).subarray(0, 16);
  const text = (s: string) => [...s].map((c) => c.charCodeAt(0));

  it('reads the content type the browser reports', () => {
    expect(mediaKind('image/jpeg; charset=binary')?.ext).toBe('jpg');
    expect(mediaKind('VIDEO/MP4')?.type).toBe('video');
    expect(mediaKind('image/svg+xml')).toBeNull();
  });

  it('recognises files by their first bytes', () => {
    expect(sniffMedia(bytes(0x89, ...text('PNG'), 0x0d, 0x0a, 0x1a, 0x0a))?.contentType).toBe('image/png');
    expect(sniffMedia(bytes(0xff, 0xd8, 0xff, 0xe0))?.contentType).toBe('image/jpeg');
    expect(sniffMedia(bytes(...text('GIF89a')))?.contentType).toBe('image/gif');
    expect(sniffMedia(bytes(...text('RIFF'), 1, 2, 3, 4, ...text('WEBP')))?.contentType).toBe('image/webp');
    expect(sniffMedia(bytes(0, 0, 0, 0x20, ...text('ftypisom')))?.contentType).toBe('video/mp4');
    expect(sniffMedia(bytes(0, 0, 0, 0x14, ...text('ftypqt  ')))?.contentType).toBe('video/quicktime');
    expect(sniffMedia(bytes(0x1a, 0x45, 0xdf, 0xa3))?.contentType).toBe('video/webm');
  });

  it('refuses anything else, such as HTML sent as an image', () => {
    expect(sniffMedia(bytes(...text('<!doctype html>')))).toBeNull();
    expect(sniffMedia(new Uint8Array([0x89, 0x50]))).toBeNull();
  });
});
