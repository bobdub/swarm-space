import { describe, expect, it } from 'vitest';
import { contentText, parseSiteTarget } from '@/lib/sites/siteRecord';
import {
  linkedPage, sitePage, SITE_MAX_BYTES, composeSiteDocument, loadsFromInternet, showsNothing, titleInHtml, normalizeSiteAddress, siteAddressProblem, siteBytes, siteContentProblem,
  suggestSiteAddress, type SiteContent,
} from '@/lib/sites/siteDocument';

const site = (parts: Partial<SiteContent> = {}): SiteContent => ({ title: 'Hello', html: '<h1>Hi</h1>', css: '', js: '', ...parts });
const parse = (content: SiteContent) => new DOMParser().parseFromString(composeSiteDocument(content), 'text/html');

describe('site addresses', () => {
  it('takes an address as people paste it', () => {
    expect(normalizeSiteAddress('  swarm://My-Site/ ')).toBe('my-site');
  });

  it('accepts short plain addresses and explains the rest', () => {
    expect(siteAddressProblem('my-site-2')).toBeNull();
    for (const bad of ['', 'ab', 'a'.repeat(33), '-site', 'site-', 'my site', 'my.site', 'sité', '../x', 'edit', 'home', 'new']) {
      expect(siteAddressProblem(bad), bad).toBeTruthy();
    }
  });

  it('suggests a usable address from a title', () => {
    expect(suggestSiteAddress('  Café & Friends! ')).toBe('cafe-friends');
    expect(suggestSiteAddress(`${'a'.repeat(31)} b`)).toBe('a'.repeat(31));
    expect(suggestSiteAddress('日本')).toBe('');
  });
});

describe('site content', () => {
  it('needs a title and something on the page', () => {
    expect(siteContentProblem(site())).toBeNull();
    expect(siteContentProblem(site({ title: '  ' }))).toMatch(/title/);
    expect(siteContentProblem(site({ html: ' ' }))).toMatch(/empty/);
  });

  it('counts bytes, not characters, against the limit', () => {
    expect(siteBytes(site({ title: '', html: 'é' }))).toBe(2);
    expect(siteContentProblem(site({ title: 'a', html: 'é'.repeat(SITE_MAX_BYTES / 2) }))).toMatch(/256 KB/);
  });
});

describe('things a site can\'t load', () => {
  it('notices scripts, styles, fonts and requests that come over the internet', () => {
    for (const parts of [
      { html: '<script src="https://cdn.example/x.js"></script>' },
      { html: '<img src="//example.com/a.png">' },
      { html: '<link rel="stylesheet" href="https://example.com/a.css">' },
      { css: '@import "https://example.com/a.css";' },
      { css: 'body { background: url( "https://example.com/a.png") }' },
      { js: 'fetch("https://example.com")' },
    ]) expect(loadsFromInternet(site(parts)), JSON.stringify(parts)).toBe(true);
  });

  it('leaves links, embedded images and plain text alone', () => {
    expect(loadsFromInternet(site({
      html: '<a href="https://example.com">x</a><img src="data:image/png;base64,AA=="><p>url(https://x)</p>',
      css: 'a { background: url(data:image/png;base64,AA==) }',
      js: 'const home = "https://example.com";',
    }))).toBe(false);
  });
});

describe('the composed page', () => {
  it('puts a snippet, its style and its script into one page', () => {
    const page = parse(site({ css: 'h1 { color: red }', js: 'let a = 1;' }));
    expect(page.title).toBe('Hello');
    expect(page.querySelector('h1')?.textContent).toBe('Hi');
    expect(page.head.querySelector('style')?.textContent).toBe('h1 { color: red }');
    expect(page.body.lastElementChild?.textContent).toBe('let a = 1;');
  });

  it('keeps a whole pasted document whole, with the title from the title box', () => {
    const page = parse(site({
      html: '<!doctype html><html lang="fr"><head><title>Old</title><meta name="viewport" content="width=500"></head><body class="x"><p>Salut</p></body></html>',
      css: 'p{}',
    }));
    expect(page.documentElement.lang).toBe('fr');
    expect(page.body.className).toBe('x');
    expect(page.title).toBe('Hello');
    expect(page.querySelectorAll('title, meta[name="viewport"]')).toHaveLength(2);
    expect(page.querySelectorAll('html, head, body')).toHaveLength(3);
  });

  it('never lets one part spill into another', () => {
    const page = parse(site({
      title: '</title><b id="t">',
      html: '<p>ok</p><!-- never closed',
      css: 'a::after { content: "</style><b id=c>" }',
      js: 'const s = "</script><b id=j>"; const t = "<!--<script>";',
    }));
    expect(page.querySelector('b')).toBeNull();
    expect(page.title).toBe('</title><b id="t">');
    expect(page.querySelectorAll('style, script')).toHaveLength(2);
    const values = new Function(`${page.querySelector('script')?.textContent}; return [s, t];`)() as string[];
    expect(values).toEqual(['</script><b id=j>', '<!--<script>']);
  });
});

describe('a page with nothing to see', () => {
  const titleOnly = site({ title: 'Hello World', html: '<title> Hello World </title>' });

  it('shows the title of a page that has only a title', () => {
    expect(parse(titleOnly).body.textContent).toBe('Hello World');
    expect(showsNothing(titleOnly)).toBe(true);
    expect(parse(site({ title: '<b>x</b>', html: '<title>x</title>' })).querySelector('b')).toBeNull();
  });

  it('adds nothing to a page that shows, draws or styles something itself', () => {
    for (const parts of [
      { html: 'just text' }, { html: '<img src="data:,">' }, { html: '<title>x</title><canvas></canvas>' },
      { html: '<title>x</title>', js: 'document.body.append("hi")' }, { html: '<title>x</title><script>1</script>' },
    ]) {
      expect(showsNothing(site(parts)), JSON.stringify(parts)).toBe(false);
      expect(parse(site(parts)).querySelector('h1')).toBeNull();
    }
    const styled = site({ html: '<title>x</title>', css: 'body::before { content: "hi" }' });
    expect(parse(styled).querySelector('h1')).toBeNull();
    expect(showsNothing(site({ html: ' ' }))).toBe(false);
  });

  it('reads the title of a page once its tag is closed', () => {
    expect(titleInHtml('<title> Hello World </title>')).toBe('Hello World');
    expect(titleInHtml('<title>Hello <p>x</p>')).toBe('');
  });
});

describe('sites of several pages', () => {
  const file = { name: 'cat.png', type: 'image/png', hash: 'a'.repeat(64), size: 10 };
  const pages = [{ path: 'about', title: 'About', html: '<p>About</p>' }];

  it('reads an address with a page, and nothing deeper', () => {
    const authorId = '0123456789abcdef';
    expect(parseSiteTarget(`swarm://Cats~${authorId}/About/`)).toEqual({ name: 'cats', authorId, page: 'about' });
    expect(parseSiteTarget('cats/about')).toEqual({ name: 'cats', page: 'about' });
    for (const bad of ['cats/a/b', 'cats//a', 'cats/a b', 'cats/../x']) expect(parseSiteTarget(bad), bad).toBeNull();
  });

  it('is hashed as before while it has one page and no files', () => {
    expect(contentText(site({ pages: [], media: [] }))).toBe('{"css":"","html":"<h1>Hi</h1>","js":"","title":"Hello"}');
    expect(contentText(site({ pages }))).toContain('"path":"about"');
  });

  it('gives each page the shared styles, and finds the page a link means', () => {
    const content = site({ css: 'p{}', pages });
    expect(sitePage(content, 'about')).toEqual({ title: 'About', html: '<p>About</p>', css: 'p{}', js: '' });
    expect(sitePage(content, 'nowhere')).toBeNull();
    for (const href of ['about', '/about', './about/', 'About#team', '/about?x']) expect(linkedPage(content, href), href).toBe('about');
    for (const href of ['/', './']) expect(linkedPage(content, href), href).toBe('');
    for (const href of ['', '#top', '?x', 'nowhere', '//about', 'https://example.com', 'about/deeper', 'javascript:about']) {
      expect(linkedPage(content, href), href).toBeNull();
    }
  });

  it('puts files where the page names them', () => {
    const html = '<img src="media/cat.png"><img src="media/gone.png"><video poster="/media/cat.png"></video><p style="background:url(media/cat.png)">';
    const text = composeSiteDocument(site({ html, css: "body{background:url('media/cat.png')}" }), new Map([['cat.png', 'data:image/png;base64,AAAA']]));
    const doc = new DOMParser().parseFromString(text, 'text/html');
    expect([...doc.images].map((i) => i.getAttribute('src'))).toEqual(['data:image/png;base64,AAAA', 'media/gone.png']);
    expect(doc.querySelector('video')?.getAttribute('poster')).toBe('data:image/png;base64,AAAA');
    expect(doc.querySelector('p')?.getAttribute('style')).toContain('url("data:image/png;base64,AAAA")');
    expect(doc.querySelector('style')?.textContent).toBe('body{background:url("data:image/png;base64,AAAA")}');
  });

  it('refuses lists that are unsound', () => {
    expect(siteContentProblem(site({ pages, media: [file] }))).toBeNull();
    const bad: Partial<SiteContent>[] = [
      { pages: [...pages, ...pages] }, { pages: [{ ...pages[0], path: '../x' }] }, { pages: [{ ...pages[0], html: ' ' }] },
      { pages: [{ ...pages[0], html: 'x'.repeat(SITE_MAX_BYTES) }] },
      { media: [file, file] }, { media: [{ ...file, type: 'text/html' }] }, { media: [{ ...file, type: 'toString' }] },
      { media: [{ ...file, name: '../cat.png' }] }, { media: [{ ...file, size: 2 ** 21 }] },
      { media: Array.from({ length: 5 }, (_, i) => ({ ...file, name: `${i}.png`, size: 2 ** 20 })) },
    ];
    for (const parts of bad) expect(siteContentProblem(site(parts)), JSON.stringify(parts).slice(0, 80)).toBeTruthy();
  });
});
