/**
 * What a Swarm Browser site is made of, and the page it becomes.
 *
 * A site is one self-contained page. Its author's parts (title, HTML, CSS and
 * JavaScript) are what is stored, signed and synced; the page is put together
 * from them on the device that shows it, so a visitor and the author's preview
 * always get the same document. Nothing here makes a page safe to run: only
 * the sandboxed frame does that (`SiteFrame`).
 */

export interface SiteContent {
  title: string;
  html: string;
  css: string;
  js: string;
}

export const SITE_TITLE_MAX = 80;
export const SITE_ADDRESS_MIN = 3;
export const SITE_ADDRESS_MAX = 32;
/** All four parts together, as UTF-8. */
export const SITE_MAX_BYTES = 256 * 1024;

/** Words the app or the browser uses in the same place as an address. */
const RESERVED_ADDRESSES = new Set(['edit', 'home', 'new']);

const encoder = new TextEncoder();

export function siteBytes(content: SiteContent): number {
  return [content.title, content.html, content.css, content.js]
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

/** Why this content can't be published, in words for the author, or null when it can. */
export function siteContentProblem(content: SiteContent): string | null {
  if (!content.title.trim()) return 'Give your site a title.';
  if (content.title.length > SITE_TITLE_MAX) return `Keep the title to ${SITE_TITLE_MAX} characters.`;
  if (![content.html, content.css, content.js].some((part) => part.trim())) return 'Your page is empty. Add some HTML first.';
  if (siteBytes(content) > SITE_MAX_BYTES) return `Your page is over the ${SITE_MAX_BYTES / 1024} KB limit.`;
  return null;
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

/**
 * The one self-contained page these parts make. The HTML part may be a snippet
 * or a whole pasted document: the browser's own parser reads it, so an unclosed
 * tag or comment can't swallow the author's CSS and JavaScript. A page with
 * only a title shows that title rather than a blank screen.
 */
export function composeSiteDocument(content: SiteContent): string {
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
  return `<!doctype html>\n${page.documentElement.outerHTML}`;
}
