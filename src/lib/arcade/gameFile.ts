/**
 * Makes one self-contained HTML page of the files of a game. A game runs in a
 * sandbox without a network, so the scripts, styles, pictures and sounds its
 * page names have to be inside it.
 */
import { siteViewAddress } from '@/lib/sites/siteSandbox';
import { SITE_VIEW_MAX } from '@/lib/sites/siteStore';
import { GAME_MAX_BYTES } from './gameListing';

/** What the author picks for a cabinet's picture becomes this wide at most. */
const COVER_WIDTH = 640;
const COVER_HEIGHT = 480;

export interface PackedGame { html: string; /** Files the page names that weren't among those picked. */ missing: string[] }

const isOutside = (path: string) => /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(path.trim());
const plain = (path: string) => { try { return decodeURIComponent(path.trim().split(/[?#]/)[0]); } catch { return path; } };

/** The folder it was picked with, and nothing for a file picked by itself. Older phones don't have this at all. */
const folderPath = (file: File) => file.webkitRelativePath ?? '';

/** `img/../a.png` seen from `css/x.css`, as a path from the folder's top. */
function resolvePath(path: string, from: string): string {
  const parts = path.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const part of plain(path).split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

const asDataUrl = (file: Blob, type: string) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file.type ? file : new Blob([file], { type }));
});

/** By path from the folder that holds the page. Files picked one by one have no folder, and are known by name. */
function byPath(files: readonly File[], page: File): Map<string, File> {
  const pathOf = (file: File) => folderPath(file) || file.name;
  const top = pathOf(page).split('/').slice(0, -1).join('/');
  return new Map(files.map((file) => [top && pathOf(file).startsWith(`${top}/`) ? pathOf(file).slice(top.length + 1) : pathOf(file), file]));
}

/** The page among the files: `index.html`, else the only HTML file. */
function findPage(files: readonly File[]): File {
  const pages = files.filter((file) => /\.html?$/i.test(file.name))
    .sort((a, b) => folderPath(a).split('/').length - folderPath(b).split('/').length);
  const page = pages.find((file) => /^index\.html?$/i.test(file.name)) ?? (pages.length === 1 ? pages[0] : undefined);
  if (page) return page;
  throw new Error(pages.length ? 'Name the page the game starts from index.html.' : 'Add the HTML file the game starts from. A game here is a web page, not a program to install.');
}

/** What a module script imports from other files. One page has nowhere to import them from. */
const importsIn = (js: string): string[] =>
  Array.from(js.matchAll(/(?:^|[;}\n])\s*(?:import|export)\b(?:[^;'"`()]*?\bfrom)?\s*["']([^"'\n]+)["']/g), ([, path]) => path).filter((path) => !path.startsWith('data:'));

export async function packGame(files: readonly File[]): Promise<PackedGame> {
  const start = findPage(files);
  const all = byPath(files, start);
  const missing = new Set<string>();
  const named = (path: string, from = ''): File | undefined => {
    if (!path.trim() || isOutside(path)) return undefined;
    const file = all.get(resolvePath(path, from)) ?? (files.some(folderPath) ? undefined : all.get(plain(path).split('/').pop()!));
    if (!file) missing.add(plain(path));
    return file;
  };
  const pictures = async (text: string, from: string): Promise<string> => {
    let out = '';
    let at = 0;
    for (const match of text.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi)) {
      const file = named(match[2], from);
      if (!file) continue;
      out += `${text.slice(at, match.index)}url("${await asDataUrl(file, 'application/octet-stream')}")`;
      at = match.index + match[0].length;
    }
    return out + text.slice(at);
  };

  /** A style sheet with the sheets it imports and its pictures inside it. `within` are the sheets this one was imported by. */
  const css = async (text: string, from: string, within: readonly File[] = []): Promise<string> => {
    let out = '';
    let at = 0;
    for (const match of text.matchAll(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?([^;]*)(?:;|$)/gi)) {
      const file = named(match[2], from);
      if (!file) continue;
      const sheet = within.includes(file) ? '' : await css(await file.text(), resolvePath(match[2], from), [...within, file]);
      const media = match[3].trim();
      out += await pictures(text.slice(at, match.index), from) + (media ? `@media ${media} {\n${sheet}\n}` : sheet);
      at = match.index + match[0].length;
    }
    return out + await pictures(text.slice(at), from);
  };
  /** The pictures a browser may choose between, each with the size or density behind it. */
  const srcset = async (text: string): Promise<string> => {
    const choices: string[] = [];
    for (const [, path, size = ''] of text.matchAll(/([^\s,]\S*[^\s,]|[^\s,])(\s+[^\s,]+)?/g)) {
      const file = named(path);
      choices.push((file ? await asDataUrl(file, 'application/octet-stream') : path) + size);
    }
    return choices.join(', ');
  };

  const page = new DOMParser().parseFromString(await start.text(), 'text/html');
  for (const script of page.querySelectorAll('script[src]')) {
    const file = named(script.getAttribute('src')!);
    if (!file) continue;
    script.removeAttribute('src');
    // A script of its own file may wait for the page; one inside it can't, unless it is a module.
    if (script.hasAttribute('defer') && script.getAttribute('type') !== 'module') page.body.append(script);
    script.textContent = (await file.text()).replace(/<(?=\/script|!--)/gi, '\\x3C');
  }
  const imported = Array.from(page.querySelectorAll('script[type="module"]'), (script) => importsIn(script.textContent ?? '')).flat();
  if (imported.length) {
    throw new Error(`This game's script imports other files (${imported.slice(0, 3).join(', ')}), which can't work inside one page. Build it into a single script first, for example with Vite or esbuild, and add that.`);
  }
  for (const link of page.querySelectorAll('link[rel~="stylesheet"][href]')) {
    const file = named(link.getAttribute('href')!);
    if (!file) continue;
    const style = page.createElement('style');
    style.textContent = (await css(await file.text(), resolvePath(link.getAttribute('href')!, ''))).replace(/<\/(?=style)/gi, '<\\/');
    link.replaceWith(style);
  }
  for (const style of page.querySelectorAll('style')) style.textContent = await css(style.textContent ?? '', '');
  for (const element of page.querySelectorAll('[style]')) element.setAttribute('style', await css(element.getAttribute('style')!, ''));
  for (const element of page.querySelectorAll('[srcset]')) element.setAttribute('srcset', await srcset(element.getAttribute('srcset')!));
  for (const name of ['src', 'poster', 'href', 'xlink:href']) {
    // Links have an `href` too: only pictures are packed by it. A selector can't find the older `xlink:href`.
    for (const element of page.querySelectorAll(name.endsWith('href') ? 'image' : `[${name}]:not(script):not(iframe)`)) {
      const file = named(element.getAttribute(name) ?? '');
      if (file) element.setAttribute(name, await asDataUrl(file, 'application/octet-stream'));
    }
  }
  if (!page.querySelector('meta[charset]')) page.head.insertAdjacentHTML('afterbegin', '<meta charset="utf-8">');
  if (!page.querySelector('meta[name="viewport"]')) page.head.insertAdjacentHTML('beforeend', '<meta name="viewport" content="width=device-width, initial-scale=1">');
  return { html: `<!doctype html>\n${page.documentElement.outerHTML}`, missing: [...missing] };
}

/** Why this game can't go in the arcade, in words for its author, or null when it can. */
export function gameProblem(html: string): string | null {
  if (!html.trim()) return 'That game is empty.';
  // An encoded address is the narrowest way it has to pass (Swarm Browser opens a game as one).
  if (new TextEncoder().encode(html).length > GAME_MAX_BYTES || siteViewAddress(html).length > SITE_VIEW_MAX) {
    return 'That game is too big. With everything inside it, a game can be about 1.5 MB.';
  }
  return null;
}

/** The picture for a cabinet, cut to its screen and small enough to travel with the listing. */
export async function makeCover(file: Blob, fits: (cover: string) => boolean): Promise<string> {
  let picture: ImageBitmap;
  try { picture = await createImageBitmap(file); } catch { throw new Error('That picture can’t be read. Use a PNG, JPEG or WebP file.'); }
  try {
    for (const [width, quality] of [[COVER_WIDTH, 0.8], [480, 0.75], [320, 0.6]]) {
      const height = width * COVER_HEIGHT / COVER_WIDTH;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const scale = Math.max(width / picture.width, height / picture.height);
      const [w, h] = [picture.width * scale, picture.height * scale];
      canvas.getContext('2d')?.drawImage(picture, (width - w) / 2, (height - h) / 2, w, h);
      // A browser that can't write WebP gives a PNG, which is too large for this.
      const cover = [canvas.toDataURL('image/webp', quality), canvas.toDataURL('image/jpeg', quality)].find((url) => !url.startsWith('data:image/png') && fits(url));
      if (cover) return cover;
    }
  } finally { picture.close(); }
  throw new Error('That picture is too detailed to travel with your game. Try a simpler one.');
}
