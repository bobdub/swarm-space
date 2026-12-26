/**
 * What a Swarm Browser site is made of, and the page it becomes.
 *
 * A site is one page or several, with the files they show. Its author's parts
 * (titles, HTML, CSS, JavaScript and the list of files) are what is stored,
 * signed and synced; a page is put together from them on the device that shows
 * it, so a visitor and the author's preview always get the same document. Nothing here makes a page safe to run: only
 * the sandboxed frame does that (`SiteFrame`).
 */

/** A page after the first. It is at `swarm://site/path` and shares the site's CSS and JavaScript. */
export interface SitePage {
  path: string;
  title: string;
  html: string;
}

/** A file the pages use as `media/name`. Its bytes travel apart, from any peer, and are checked against the hash. */
export interface SiteMedia {
  name: string;
  type: string;
  hash: string;
  size: number;
}

/** `title` and `html` are the first page's. Devices from before there were more pages show only that one. */
export interface SiteContent {
  title: string;
  html: string;
  css: string;
  js: string;
  pages?: SitePage[];
  media?: SiteMedia[];
}

export const SITE_TITLE_MAX = 80;
export const SITE_ADDRESS_MIN = 3;
export const SITE_ADDRESS_MAX = 32;
/** All the text of a site together, as UTF-8. */
export const SITE_MAX_BYTES = 256 * 1024;
/** Pages after the first. */
export const SITE_MAX_PAGES = 30;
export const SITE_MAX_FILES = 40;
export const MEDIA_FILE_MAX_BYTES = 1024 * 1024;
export const MEDIA_MAX_BYTES = 4 * 1024 * 1024;
/** By type, the ending a file's name gets. Nothing here can run or hold another page. */
export const MEDIA_TYPES: Readonly<Record<string, string>> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg',
  'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/mp4': 'm4a',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'font/woff2': 'woff2',
};

/** Words the app or the browser uses in the same place as an address. */
const RESERVED_ADDRESSES = new Set(['edit', 'home', 'new']);

const encoder = new TextEncoder();

export function siteBytes(content: SiteContent): number {
  return [content.title, content.html, content.css, content.js, ...(content.pages ?? []).flatMap(({ path, title, html }) => [path, title, html])]
    .reduce((sum, part) => sum + encoder.encode(part).length, 0);
}

/** An address as typed or pasted (`swarm://My-Site/`) in the form it is stored in. */
export function normalizeSiteAddress(input: string): string {
  return input.trim().toLowerCase().replace(/^swarm:\/\//, '').replace(/\/+$/, '');
}

/** Why a normalized address can't be used, in words for the author, or null when it can. */
export function siteAddressProblem(address: string): string | null {
  if (!address) return 'Choose a short address.';
  if (!/^[a-z0-9-]+$/.test(address)) return 'Use only letters a to z, numbers and hyphens.';
  if (address.length < SITE_ADDRESS_MIN) return `Use at least ${SITE_ADDRESS_MIN} characters.`;
  if (address.length > SITE_ADDRESS_MAX) return `Use at most ${SITE_ADDRESS_MAX} characters.`;
  if (address.startsWith('-') || address.endsWith('-')) return "An address can't start or end with a hyphen.";
  if (RESERVED_ADDRESSES.has(address)) return 'That address is reserved. Choose another.';
  return null;
}

/** An address made from a title, or an empty string when the title has nothing usable. */
export function suggestSiteAddress(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, SITE_ADDRESS_MAX)
    .replace(/^-+|-+$/g, '');
}

/** Why this can't be the address of a page within its site, or null when it can. */
export function pagePathProblem(path: string): string | null {
  if (!path) return 'Choose a short address for the page.';
  return /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(path) ? null : 'Use up to 40 letters a to z, numbers and hyphens for the page address.';
}

const twice = (names: string[]) => names.find((name, i) => names.indexOf(name) !== i);

function pagesProblem(pages: SitePage[]): string | null {
  if (pages.length > SITE_MAX_PAGES) return `A site can have ${SITE_MAX_PAGES + 1} pages.`;
  for (const { path, title, html } of pages) {
    const wrong = pagePathProblem(path);
    if (wrong) return wrong;
    if (!title.trim()) return `Give the page /${path} a title.`;
    if (title.length > SITE_TITLE_MAX) return `Keep the title of /${path} to ${SITE_TITLE_MAX} characters.`;
    if (!html.trim()) return `The page /${path} is empty. Add some HTML, or remove it.`;
  }
  const same = twice(pages.map(({ path }) => path));
  return same ? `Two pages have the address /${same}.` : null;
}

function mediaProblem(media: SiteMedia[]): string | null {
  if (media.length > SITE_MAX_FILES) return `A site can have ${SITE_MAX_FILES} files.`;
  for (const { name, type, hash, size } of media) {
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name) || !/^[0-9a-f]{64}$/.test(hash) || !Object.prototype.hasOwnProperty.call(MEDIA_TYPES, type)) return 'One of the files can’t be used.';
    if (!Number.isInteger(size) || size < 1 || size > MEDIA_FILE_MAX_BYTES) return `${name} is over the ${MEDIA_FILE_MAX_BYTES / 1024 / 1024} MB limit for one file.`;
  }
  const same = twice(media.map(({ name }) => name));
  if (same) return `Two files are called ${same}.`;
  return media.reduce((sum, { size }) => sum + size, 0) > MEDIA_MAX_BYTES ? `The files are over the ${MEDIA_MAX_BYTES / 1024 / 1024} MB limit for one site.` : null;
}

/** Why this content can't be published, in words for the author, or null when it can. */
export function siteContentProblem(content: SiteContent): string | null {
  if (!content.title.trim()) return 'Give your site a title.';
  if (content.title.length > SITE_TITLE_MAX) return `Keep the title to ${SITE_TITLE_MAX} characters.`;
  if (![content.html, content.css, content.js].some((part) => part.trim())) return 'Your page is empty. Add some HTML first.';
  if (siteBytes(content) > SITE_MAX_BYTES) return `Your page is over the ${SITE_MAX_BYTES / 1024} KB limit.`;
  return pagesProblem(content.pages ?? []) ?? mediaProblem(content.media ?? []);
}

/** One page of a site as a site of its own: the first for no path, null when there is no such page. */
export function sitePage(content: SiteContent, path = ''): SiteContent | null {
  const { css, js, media } = content;
  const page = path ? content.pages?.find((p) => p.path === path) : content;
  return page ? { title: page.title, html: page.html, css, js, ...(media && { media }) } : null;
}

/**
 * The page of the same site that a link in it leads to: `about`, `/about` and
 * `./about#team` do, and `/` or `./` is the first page (''). Null for any other link.
 */
export function linkedPage(content: SiteContent, href: string): string | null {
  const [, path] = /^(?:\.?\/)?([a-z0-9-]*)\/?(?:[?#].*)?$/i.exec(href.trim()) ?? [];
  if (path === undefined || /^[?#]|^$/.test(href.trim())) return null;
  const wanted = path.toLowerCase();
  return sitePage(content, wanted) ? wanted : null;
}

/**
 * Whether the page asks for anything over the internet. A site can't: the frame
 * it runs in has no network, so the author should hear it before publishing.
 */
export function loadsFromInternet({ html, css, js }: SiteContent): boolean {
  const page = parse(html);
  const remote = (value: string | null) => /^\s*(https?:)?\/\//i.test(value ?? '');
  const styles = [css, ...Array.from(page.querySelectorAll('style'), (style) => style.textContent ?? '')].join('\n');
  return Array.from(page.querySelectorAll('[src], link[href]'))
    .some((element) => remote(element.getAttribute(element.matches('link') ? 'href' : 'src')))
    || /(url\(\s*|@import\s+)["']?\s*(https?:)?\/\//i.test(styles)
    || /\b(fetch|import|WebSocket|EventSource)\s*\(\s*["'`](https?:|wss?:)?\/\//.test(js);
}

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

/** The title a pasted page gives itself, or an empty string. */
export function titleInHtml(html: string): string {
  // Until its tag is closed, a title swallows the rest of the page.
  return /<\/title/i.test(html) ? parse(html).title.slice(0, SITE_TITLE_MAX) : '';
}

/** No text and no element a visitor could see: a `<title>` only names the page. */
function bodyIsEmpty(page: Document): boolean {
  const body = page.body.cloneNode(true) as Element;
  body.querySelectorAll('script, style, template, noscript, link, meta, title').forEach((element) => element.remove());
  return !body.childElementCount && !body.textContent?.trim();
}

/** Whether something was written but a visitor would see none of it. A script may still draw the page, so it counts as something. */
export function showsNothing({ html, css, js }: SiteContent): boolean {
  if (js.trim() || !(html.trim() || css.trim())) return false;
  const page = parse(html);
  return !page.querySelector('script') && bodyIsEmpty(page);
}

/** Keeps text from closing the style element it sits in; `\/` is still `/` to CSS. */
const insideStyle = (css: string) => css.replace(/<\/(?=style)/gi, '<\\/');

/** The same for a script element; `\x3C` is still `<` in a string or a pattern. */
const insideScript = (js: string) => js.replace(/<(?=\/script|!--)/gi, '\\x3C');

const MEDIA_LINK = /^(?:\.?\/)?media\/([^/?#]+)$/;

/** Puts files in place of `media/name`, in attributes and in CSS. A script can't fetch one: it finds them in the page. */
function placeMedia(page: Document, media: ReadonlyMap<string, string>): void {
  for (const name of ['src', 'poster', 'href', 'xlink:href']) {
    for (const element of page.querySelectorAll(name.includes('href') ? 'image' : `[${name}]`)) {
      const url = media.get(MEDIA_LINK.exec(element.getAttribute(name)?.trim() ?? '')?.[1] ?? '');
      if (url) element.setAttribute(name, url);
    }
  }
  const inCss = (css: string) => css.replace(/url\(\s*(["']?)(?:\.?\/)?media\/([a-z0-9._-]+)\1\s*\)/gi, (all, _quote, name: string) => {
    const url = media.get(name);
    return url ? `url("${url}")` : all;
  });
  for (const style of page.querySelectorAll('style')) style.textContent = inCss(style.textContent ?? '');
  for (const element of page.querySelectorAll('[style*="media/"]')) element.setAttribute('style', inCss(element.getAttribute('style')!));
}

/**
 * The one self-contained page these parts make, with `media` (by name, as data
 * addresses) in place. For a page after the first, pass what `sitePage` gives. The HTML part may be a snippet
 * or a whole pasted document: the browser's own parser reads it, so an unclosed
 * tag or comment can't swallow the author's CSS and JavaScript. A page with
 * only a title shows that title rather than a blank screen.
 */
export function composeSiteDocument(content: SiteContent, media?: ReadonlyMap<string, string>): string {
  // A parsed document is inert: no script in it runs and nothing is fetched.
  const page = parse(content.html);
  const add = (parent: Element, tag: string, attributes: Record<string, string>, text = '') => {
    const element = page.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    element.textContent = text;
    parent.append(element);
  };

  // With styles of its own, an empty body may be meant: a page can be drawn in CSS alone.
  if (content.html.trim() && showsNothing(content) && !content.css.trim() && !page.querySelector('style')) {
    add(page.body, 'h1', {}, content.title);
  }
  page.title = content.title;
  if (!page.querySelector('meta[charset]')) add(page.head, 'meta', { charset: 'utf-8' });
  if (!page.querySelector('meta[name="viewport"]')) {
    add(page.head, 'meta', { name: 'viewport', content: 'width=device-width, initial-scale=1' });
  }
  if (content.css.trim()) add(page.head, 'style', {}, insideStyle(content.css));
  if (content.js.trim()) add(page.body, 'script', {}, insideScript(content.js));
  if (media?.size) placeMedia(page, media);
  return `<!doctype html>\n${page.documentElement.outerHTML}`;
}
