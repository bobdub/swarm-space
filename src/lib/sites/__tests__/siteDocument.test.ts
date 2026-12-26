import { describe, expect, it } from 'vitest';
import {
  SITE_MAX_BYTES, composeSiteDocument, loadsFromInternet, showsNothing, titleInHtml, normalizeSiteAddress, siteAddressProblem, siteBytes, siteContentProblem,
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
