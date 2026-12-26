import { describe, expect, it } from 'vitest';
import { siteContentProblem, type SiteContent } from '@/lib/sites/siteDocument';
import { gameUrl, sharedBy } from '../arcadePath';
import { gameProblem, packGame } from '../gameFile';
import { cashUrl, GAME_MAX_BYTES, listingPage, priceLine, readListing, type GameListing } from '../gameListing';

const copy = { hash: 'a'.repeat(64), size: 1000, host: 'peer-host' };
const COVER = 'data:image/webp;base64,AAAA';
const marked = (listing: unknown): SiteContent => ({ ...listingPage('T', '', { blurb: '', copy }), html: `<meta name="swarm-game" content="${encodeURIComponent(JSON.stringify(listing))}">` });

describe('a listing', () => {
  it('comes back from its page as it was written, and is a page any release can publish', () => {
    const listing: GameListing = { blurb: 'Bees & "wasps" <3 it’s fun', copy, priceSwarm: 2.5, cash: { price: '4.99', url: 'https://shop.example/bees' }, demo: `demo~${'a'.repeat(16)}` };
    const page = listingPage('Bees <b>', COVER, listing);
    expect(readListing(page)).toEqual({ ...listing, cover: COVER });
    expect(siteContentProblem(page)).toBeNull();
    expect(page.html).not.toContain('<b>');
    expect(priceLine(listing)).toBe('2.5 SWARM or $4.99');
    expect(priceLine({})).toBe('Free');
  });

  it('is refused when somebody made it up', () => {
    expect(readListing({ title: 'T', html: '<p>hello</p>', css: '', js: '' })).toBeNull();
    const page = `game~${'a'.repeat(16)}`;
    for (const bad of [
      null, 7, {}, { blurb: 'x' }, { blurb: 'x'.repeat(401), copy }, { blurb: '', copy: { ...copy, hash: 'zz' } }, { blurb: '', copy: { ...copy, host: 'x"' } },
      { blurb: '', copy: { ...copy, size: GAME_MAX_BYTES + 1 } }, { blurb: '', copy, priceSwarm: -1 }, { blurb: '', copy, priceSwarm: 0.001 },
      { blurb: '', copy, cash: { price: '5', url: 'javascript:alert(1)' } }, { blurb: '', copy, cash: { price: 'cheap', url: 'https://a.example' } },
      { blurb: '', copy, page }, { blurb: '', page, priceSwarm: 1 },
    ]) expect(readListing(marked(bad)), JSON.stringify(bad)?.slice(0, 80)).toBeNull();
    expect(readListing(marked({ blurb: '', page }))).toEqual({ blurb: '', page, cover: '' });
  });

  it('only sends buyers to a plain https address', () => {
    expect(cashUrl('https://shop.example/x?y=1')).toBe('https://shop.example/x?y=1');
    for (const bad of ['http://shop.example', 'https://me:pw@shop.example', 'https://localhost', 'data:text/html,x', 'shop.example', 5]) expect(cashUrl(bad)).toBeNull();
  });

  it('is shared with the device that has it', () => {
    const url = new URL(gameUrl('https://swarm.example', `bees~${'a'.repeat(16)}`, 'peer-abc'));
    expect(url.pathname).toBe(`/arcade/bees~${'a'.repeat(16)}`);
    expect(sharedBy(url.hash)).toBe('peer-abc');
    expect(sharedBy('#%E0')).toBeNull();
    expect(sharedBy('#top')).toBeNull();
  });
});

const file = (path: string, text: string, type = '') => {
  const made = new File([text], path.split('/').pop()!, { type });
  if (path.includes('/')) Object.defineProperty(made, 'webkitRelativePath', { value: path });
  return made;
};

describe('packing the files of a game', () => {
  it('puts scripts, styles and pictures of a folder inside its page', async () => {
    const { html, missing } = await packGame([
      file('bees/index.html', '<!doctype html><title>B</title><link rel="stylesheet" href="css/a.css"><img src="./img/a.png?v=2"><img src="gone.png"><img src="data:x"><b style="color: red; background: url(img/a.png)"></b><script src="js/a.js"></script>'),
      file('bees/css/a.css', 'body { background: url("../img/a.png") } i { background: url(https://x.example/a.png) }'),
      file('bees/img/a.png', 'PNG', 'image/png'),
      file('bees/js/a.js', 'const s = "</script>"; go()'),
    ]);
    const page = new DOMParser().parseFromString(html, 'text/html');
    const picture = `data:image/png;base64,${btoa('PNG')}`;
    expect(page.querySelector('img')?.getAttribute('src')).toBe(picture);
    expect(page.querySelector('style')?.textContent).toContain(`url("${picture}")`);
    expect(page.querySelector('b')?.getAttribute('style')).toBe(`color: red; background: url("${picture}")`);
    expect(page.querySelector('script[src], link')).toBeNull();
    expect(page.querySelectorAll('script')).toHaveLength(1);
    expect(page.querySelector('script')?.textContent).toContain('go()');
    expect(missing).toEqual(['gone.png']);
    expect(html).toContain('charset');
  });

  it('puts in every picture a browser may choose, and style sheets that other ones import', async () => {
    const { html, missing } = await packGame([
      file('g/index.html', '<link rel="stylesheet" href="css/a.css"><img src="s.png" srcset="s.png, big.png 2x,gone.png 3x, data:image/png;base64,AA 4x"><svg><image xlink:href="s.png"/></svg>'),
      file('g/css/a.css', '@import "more/b.css"; @import url(wide.css) (min-width: 9px); i { color: red }'),
      file('g/css/more/b.css', '@import "../a.css"; b { background: url(../../s.png) }'), file('g/css/wide.css', 'u { color: blue }'),
      file('g/s.png', 'S', 'image/png'), file('g/big.png', 'B', 'image/png'),
    ]);
    const page = new DOMParser().parseFromString(html, 'text/html');
    const [small, big] = ['S', 'B'].map((text) => `data:image/png;base64,${btoa(text)}`);
    expect(page.querySelector('img')?.getAttribute('srcset')).toBe(`${small}, ${big} 2x, gone.png 3x, data:image/png;base64,AA 4x`);
    expect(page.querySelector('image')?.getAttribute('xlink:href')).toBe(small);
    const sheet = page.querySelector('style')!.textContent!;
    expect(sheet).not.toContain('@import');
    expect(sheet.replace(/\s+/g, ' ')).toContain(`b { background: url("${small}") } @media (min-width: 9px) { u { color: blue } } i { color: red }`);
    expect(missing).toEqual(['gone.png']);
  });

  it('finds files that were picked one by one, by name', async () => {
    const { html, missing } = await packGame([file('play.html', '<script src="js/a.js"></script>'), file('a.js', 'go()')]);
    expect(html).toContain('go()');
    expect(missing).toEqual([]);
  });

  it('turns down modules that import other files, which one page can’t', async () => {
    const pack = (js: string) => packGame([file('g/index.html', '<script type="module" src="main.js"></script>'), file('g/main.js', js), file('g/b.js', 'export const b = 1')]);
    for (const js of ["import { b } from './b.js';", 'const a=1;import{b}from"./b.js";b()', "import './b.js'", "export * from './b.js'", "import * as T from 'three';", "import {\n  b,\n} from './b.js'"]) {
      await expect(pack(js), js).rejects.toThrow(/single script/);
    }
    for (const js of ["export const from = './b.js'", "const s = { import: './b.js' }", 'start()']) expect((await pack(js)).missing).toEqual([]);
  });

  it('says what is wrong with files it can’t use', async () => {
    await expect(packGame([file('game.exe', 'MZ')])).rejects.toThrow(/HTML file/);
    await expect(packGame([file('a.html', ''), file('b.html', '')])).rejects.toThrow(/index\.html/);
    expect(gameProblem('<p>hi</p>')).toBeNull();
    expect(gameProblem(' ')).toMatch(/empty/);
    expect(gameProblem('<!--' + 'x'.repeat(GAME_MAX_BYTES) + '-->')).toMatch(/too big/);
  });
});
