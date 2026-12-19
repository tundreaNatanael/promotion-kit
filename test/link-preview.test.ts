import { describe, expect, it } from 'vitest';
import { parseLinkMeta, publicHttpUrl } from '../worker/link-preview';

const PAGE = 'https://www.example.org/news/care-at-home';

describe('parseLinkMeta', () => {
  it('reads Open Graph tags, whatever the attribute order or quoting', () => {
    const html = `<html><head>
      <title>Fallback title</title>
      <meta property="og:title" content="[SAMPLE] Care at home &amp; why it matters">
      <meta content='[SAMPLE] A short description.' property='og:description' />
      <meta property=og:image content=/img/cover.jpg>
      <meta property="og:site_name" content="[SAMPLE] Hospice">
    </head></html>`;
    expect(parseLinkMeta(html, PAGE)).toEqual({
      title: '[SAMPLE] Care at home & why it matters',
      description: '[SAMPLE] A short description.',
      imageUrl: 'https://www.example.org/img/cover.jpg',
      site: '[SAMPLE] Hospice',
    });
  });

  it('falls back to Twitter tags, the title tag, the description tag and the host name', () => {
    const html = `<title>
        Plain   title &#8211; site
      </title>
      <meta name="description" content="Plain description.">
      <meta name="twitter:image" content="https://cdn.example.org/card.png">`;
    expect(parseLinkMeta(html, PAGE)).toEqual({
      title: 'Plain title – site',
      description: 'Plain description.',
      imageUrl: 'https://cdn.example.org/card.png',
      site: 'example.org',
    });
  });

  it('copes with a ">" inside a quoted value', () => {
    expect(parseLinkMeta('<meta property="og:title" content="Home > News">', PAGE).title).toBe('Home > News');
  });

  it('gives only the host name for a page with no metadata', () => {
    expect(parseLinkMeta('<p>Hello</p>', PAGE)).toEqual({ title: null, description: null, imageUrl: null, site: 'example.org' });
  });

  it('drops a picture that is not on a public web address', () => {
    expect(parseLinkMeta('<meta property="og:image" content="http://127.0.0.1/a.png">', PAGE).imageUrl).toBeNull();
    expect(parseLinkMeta('<meta property="og:image" content="data:image/png;base64,AAAA">', PAGE).imageUrl).toBeNull();
  });

  it('shortens a very long title', () => {
    const title = parseLinkMeta(`<title>${'word '.repeat(200)}</title>`, PAGE).title!;
    expect(title.length).toBeLessThanOrEqual(300);
    expect(title.endsWith('…')).toBe(true);
  });
});

describe('publicHttpUrl', () => {
  it('accepts ordinary web addresses', () => {
    expect(publicHttpUrl('https://example.org/a?b=1')?.hostname).toBe('example.org');
    expect(publicHttpUrl('http://sub.example.co.uk:80/')?.hostname).toBe('sub.example.co.uk');
  });

  it('refuses anything that could reach a private network', () => {
    for (const url of [
      'http://localhost/',
      'http://intranet/',
      'http://127.0.0.1/',
      'http://2130706433/',
      'http://0x7f.0.0.1/',
      'http://10.0.0.5/admin',
      'http://[::1]/',
      'http://printer.local/',
      'http://db.internal/',
      'https://example.org:8443/',
      'https://user:pass@example.org/',
      'ftp://example.org/file',
      'file:///etc/passwd',
      'not a url',
    ]) {
      expect(publicHttpUrl(url), url).toBeNull();
    }
  });
});
