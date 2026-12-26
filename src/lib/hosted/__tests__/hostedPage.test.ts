import { describe, expect, it, vi } from 'vitest';
import { contentText, hashBytes, readContent, type SiteHead } from '@/lib/sites/siteRecord';
import { composeSiteDocument, siteContentProblem } from '@/lib/sites/siteDocument';
import { GameRounds } from '../gameRounds';
import { HOSTED_EXAMPLE, hostedNotice, hostOf, rulesProblem } from '../hostedPage';
import { rulesProgram, type Rules } from '../rulesRunner';

const HOST = 'peer-0123456789abcdef';

describe('what is published for a hosted page', () => {
  it('is an ordinary site that every release can check, keep and pass on unchanged', async () => {
    const notice = hostedNotice(HOSTED_EXAMPLE.view, HOST);
    expect(siteContentProblem(notice)).toBeNull();
    expect(Object.keys(notice).sort()).toEqual(['css', 'html', 'js', 'title']);
    const bytes = new TextEncoder().encode(contentText(notice));
    const head = { title: notice.title, size: bytes.length, hash: await hashBytes(bytes) } as SiteHead;
    const kept = await readContent(head, bytes);
    expect(kept && contentText(kept)).toBe(contentText(notice));
    expect(kept && hostOf(kept)).toBe(HOST);
  });

  it('gives away the title and the description, and none of the view or the rules', () => {
    const view = { title: 'Quiz', html: '<meta name="description" content="Three &quot;hard&quot; <questions>"><p>view text</p>', css: '.view-css{}', js: 'viewScript()' };
    const text = JSON.stringify(hostedNotice(view, HOST));
    expect(text).toContain('Three');
    for (const secret of ['view text', 'view-css', 'viewScript']) expect(text).not.toContain(secret);
    expect(composeSiteDocument(hostedNotice(view, HOST))).toContain('Hosted live');
  });

  it('is told from a page that only mentions the mark', () => {
    expect(hostOf({ title: 'x', html: `<p>hi</p><meta name="swarm-page" content="hosted" data-host="${HOST}">`, css: '', js: '' })).toBeNull();
    expect(() => hostedNotice(HOSTED_EXAMPLE.view, 'peer-"><script>')).toThrow();
    expect(rulesProblem(' ')).toMatch(/start and a play/);
  });
});

/** The program as the worker runs it, with the worker's own globals stood in for. */
function runHere(code: string): Rules {
  const waiting = new Map<number, (answer: { text?: string; error?: string }) => void>();
  const self: { onmessage?: (event: { data: unknown }) => void; postMessage: (m: { id?: number }) => void } = {
    postMessage: (m) => { if (m.id !== undefined) waiting.get(m.id)?.(m); },
  };
  new Function('self', rulesProgram(code))(self);
  let id = 0;
  return {
    call: (fn, args) => new Promise((resolve, reject) => {
      waiting.set(++id, ({ text, error }) => (text === undefined ? reject(new Error(error)) : resolve(text)));
      self.onmessage?.({ data: { id, fn, args: JSON.stringify(args) } });
    }),
    stop: vi.fn(),
  };
}

describe('the rounds on a hosted page', () => {
  it('plays the example, and never shows the secret', async () => {
    const rounds = new GameRounds(runHere(HOSTED_EXAMPLE.rules));
    const seen = [await rounds.open('ann')];
    for (let guess = 1; guess <= 20 && !seen.at(-1)!.over; guess++) {
      if (guess === 4) guess = 21; // refused, and costs no try
      const next = await rounds.play('ann', { guess });
      if (next) seen.push(next);
    }
    expect(seen.every(({ show }) => Object.keys(show as object).join() === 'message')).toBe(true);
    expect(JSON.stringify(seen.filter((s) => !s.over))).not.toMatch(/secret/);
  });

  it('ends a round with its win, so the same winning input pays once', async () => {
    const rounds = new GameRounds(runHere("function start(){return {state:1,show:'go'}} function play({input}){return {state:1,show:'done',win:input==='right'}}"));
    await rounds.open('ann');
    expect(await rounds.play('ann', 'wrong')).toMatchObject({ win: null, over: false });
    expect(await rounds.play('ann', 'right')).toMatchObject({ win: true, over: true });
    expect(await rounds.play('ann', 'right')).toBeNull();
    // Another player's round is their own, and nobody plays without one.
    expect(await rounds.play('bo', 'right')).toBeNull();
    expect(await rounds.open('ann')).toMatchObject({ over: true, win: null });
    await rounds.restart('ann');
    expect(await rounds.play('ann', 'right')).toMatchObject({ win: true });
  });

  it('counts no win at the start, and refuses answers it can not use', async () => {
    const free = new GameRounds(runHere('function start(){return {win:true}} function play(){return {win:-5}}'));
    expect(await free.open('ann')).toMatchObject({ win: null, over: true });
    const odd = new GameRounds(runHere("function start(){return {}} function play({input}){ if (input==='big') return {state:'x'.repeat(40000)}; if (input==='nan') return {win:'lots'}; return 7 }"));
    await odd.open('ann');
    for (const input of ['big', 'nan', 'number']) await expect(odd.play('ann', input)).rejects.toThrow();
    await expect(new GameRounds(runHere('const a = 1;')).open('ann')).rejects.toThrow(/function called start/);
  });
});
