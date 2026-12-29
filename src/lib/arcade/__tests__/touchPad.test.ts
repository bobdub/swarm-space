import { afterEach, describe, expect, it } from 'vitest';
import { HOUSE_GAMES } from '../house';
import { MEMBER_PAD, PAD_KEYS, PAD_ROOM, touchPadScript, withTouchPad, type PadLayout } from '../touchPad';

/** What a game would hear. */
const heard: string[] = [];
const hear = (e: KeyboardEvent) => { heard.push(`${e.type} ${e.code}${e.repeat ? ' again' : ''}`); };
const real = EventTarget.prototype.addEventListener;
const touchScreen = (yes: boolean) => { window.matchMedia = ((query: string) => ({ matches: yes && query.includes('coarse') })) as unknown as typeof window.matchMedia; };

function start(layout: PadLayout): HTMLElement | null {
  new Function(touchPadScript(layout))();
  return document.getElementById('swarm-pad');
}
const pointer = (target: Element, type: string, at: { x?: number; y?: number } = {}) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: at.x ?? 0, clientY: at.y ?? 0 });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  target.dispatchEvent(event);
};
const named = (pad: HTMLElement, name: string) => [...pad.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name || b.textContent === name)!;

describe('touch controls', () => {
  afterEach(() => {
    EventTarget.prototype.addEventListener = real;
    for (const from of [window, document]) { from.removeEventListener('keydown', hear); from.removeEventListener('keyup', hear); }
    document.getElementById('swarm-pad')?.remove();
    document.documentElement.style.removeProperty('--pad');
    heard.length = 0;
  });

  it('press the keys a game listens for, down while held and up when let go', () => {
    touchScreen(true);
    window.addEventListener('keydown', hear); window.addEventListener('keyup', hear);
    const pad = start({ left: [{ label: '◀', code: 'ArrowLeft', name: 'Move left' }], right: [{ label: 'Drop', code: 'Space', name: 'Drop the crate' }], show: 'touch' })!;
    const left = named(pad, 'Move left'), drop = named(pad, 'Drop the crate');
    pointer(left, 'pointerdown'); pointer(drop, 'pointerdown'); pointer(drop, 'pointerup'); pointer(left, 'pointerup');
    expect(heard).toEqual(['keydown ArrowLeft', 'keydown Space', 'keyup Space', 'keyup ArrowLeft']);
  });

  it('keep a touch on a button away from the game under it', () => {
    touchScreen(true);
    let touches = 0;
    const count = () => { touches += 1; };
    window.addEventListener('pointerdown', count);
    const pad = start({ left: 4, right: [{ label: 'A', code: 'Space', name: 'Space' }], show: 'touch' })!;
    pointer(named(pad, 'Space'), 'pointerdown');
    window.removeEventListener('pointerdown', count);
    expect(touches).toBe(0);
  });

  it('steer with the stick: one arrow at a time four ways, two on a diagonal eight ways', () => {
    touchScreen(true);
    window.addEventListener('keydown', hear); window.addEventListener('keyup', hear);
    for (const ways of [4, 8] as const) {
      heard.length = 0;
      const stick = start({ left: ways, right: [], show: 'touch' })!.querySelector('.stick')!;
      stick.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
      pointer(stick, 'pointerdown', { x: 50, y: 5 });
      pointer(stick, 'pointermove', { x: 95, y: 5 });
      pointer(stick, 'pointermove', { x: 95, y: 50 });
      pointer(stick, 'pointerup');
      expect(heard, String(ways)).toEqual(ways === 4
        ? ['keydown ArrowUp', 'keyup ArrowUp', 'keydown ArrowRight', 'keyup ArrowRight']
        : ['keydown ArrowUp', 'keydown ArrowRight', 'keyup ArrowUp', 'keyup ArrowRight']);
      document.getElementById('swarm-pad')!.remove();
    }
  });

  it('stay away where a mouse is the pointer, until the screen is touched', () => {
    touchScreen(false);
    expect(start({ left: 4, right: [], show: 'touch' })).toBeNull();
    window.dispatchEvent(new Event('touchstart'));
    expect(document.getElementById('swarm-pad')?.classList.contains('off')).toBe(false);
  });

  it('keep room under a house game while shown, and give it back when hidden', () => {
    touchScreen(true);
    window.addEventListener('keydown', hear); window.addEventListener('keyup', hear);
    // Upright, as a phone is held. Lying on its side the game leaves room beside it.
    const size = [window.innerWidth, window.innerHeight];
    Object.assign(window, { innerWidth: 390, innerHeight: 800 });
    const pad = start({ left: 4, right: [{ label: 'A', code: 'Space', name: 'Space' }], show: 'touch', room: true })!;
    expect(document.documentElement.style.getPropertyValue('--pad')).toBe(`${PAD_ROOM}px`);
    pointer(named(pad, 'Space'), 'pointerdown');
    pointer(named(pad, 'Hide controls'), 'pointerup');
    expect(heard).toEqual(['keydown Space', 'keyup Space']);
    expect(pad.classList.contains('off')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--pad')).toBe('0px');
    named(pad, 'Show controls').click();
    expect(pad.classList.contains('off')).toBe(false);
    Object.assign(window, { innerWidth: 800, innerHeight: 390 });
    window.dispatchEvent(new Event('resize'));
    expect(document.documentElement.style.getPropertyValue('--pad')).toBe('0px');
    Object.assign(window, { innerWidth: size[0], innerHeight: size[1] });
  });

  it('open by themselves on a member’s game only when it reads the keyboard', () => {
    touchScreen(true);
    const pad = start(MEMBER_PAD)!;
    expect(pad.classList.contains('off')).toBe(true);
    expect(named(pad, 'Show controls')).toBeTruthy();
    document.addEventListener('keydown', hear);
    expect(pad.classList.contains('off')).toBe(false);
    // The stick can press W, A, S and D for games that read those.
    named(pad, 'Keys: arrows').click();
    const stick = pad.querySelector('.stick')!;
    stick.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
    pointer(stick, 'pointerdown', { x: 5, y: 50 });
    expect(heard).toEqual(['keydown KeyA']);
    pointer(stick, 'pointerup');
  });

  it('go ahead of a member’s game without changing it', () => {
    const page = withTouchPad('<!doctype html><title>Mine</title><script>let mine = 1;</script>');
    expect(page.endsWith('<!doctype html><title>Mine</title><script>let mine = 1;</script>')).toBe(true);
    expect(page.startsWith('<script>')).toBe(true);
  });

  it('are on every house game, pressing only keys that game reads', async () => {
    for (const game of HOUSE_GAMES) {
      const scripts = [...new DOMParser().parseFromString(await game.load(), 'text/html').querySelectorAll('script')].map((s) => s.textContent!);
      expect(scripts, game.id).toHaveLength(2);
      const layout = JSON.parse(/const PAD = (\{.*?\}), KEYS = /.exec(scripts[1])![1]) as PadLayout;
      expect(layout).toMatchObject({ show: 'touch', room: true });
      const codes = [...(Array.isArray(layout.left) ? layout.left.map((b) => b.code) : ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft']), ...layout.right.map((b) => b.code)];
      expect(codes.length, game.id).toBeGreaterThan(1);
      for (const code of codes) {
        expect(PAD_KEYS[code], code).toBeTruthy();
        expect(scripts[0], `${game.id} ${code}`).toContain(code);
      }
    }
  });
});
