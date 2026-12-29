/**
 * On-screen controls for a game played by touch: a stick and buttons that press
 * the keys the game already listens for. They are part of the game's own page,
 * inside its sandbox, so they work the same in a browser, in Swarm Browser and
 * on Android, and give the page nothing it didn't have.
 */

export interface PadButton {
  /** What is written on it: a letter, a word or an arrow. */
  label: string;
  /** The key it presses, as `KeyboardEvent.code`. One of `PAD_KEYS`. */
  code: string;
  /** What it does, for a screen reader. */
  name: string;
  /** A long one, for a thumb that doesn't look. */
  wide?: boolean;
}

export interface PadLayout {
  /** Under the left thumb: a stick that presses the arrow keys (four ways, or eight with diagonals), or buttons. */
  left: 4 | 8 | readonly PadButton[];
  /** Under the right thumb. */
  right: readonly PadButton[];
  /** The page keeps room under its picture for the controls (`--pad`) while the screen is upright. */
  room?: boolean;
  /**
   * `touch`: shown wherever a finger is the pointer. `keys`: shown there only
   * once the game listens for keys, since a game made for touch needs none;
   * otherwise only the small button that brings them up.
   */
  show: 'touch' | 'keys';
  /** A switch between the arrow keys and W, A, S and D for the stick. */
  letters?: boolean;
  /** Held keys repeat, as a keyboard's do. */
  repeat?: boolean;
}

/** Every key a pad can press: what `key` and the old `keyCode` say for each `code`. */
export const PAD_KEYS: Record<string, readonly [string, number]> = {
  ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40],
  KeyA: ['a', 65], KeyW: ['w', 87], KeyD: ['d', 68], KeyS: ['s', 83],
  Space: [' ', 32], Enter: ['Enter', 13], KeyX: ['x', 88], KeyZ: ['z', 90],
};

/** How much room a page keeps for the controls, in CSS pixels. */
export const PAD_ROOM = 196;

/** For a member's game, whose keys we can only guess: arrows, Space and Enter. */
export const MEMBER_PAD: PadLayout = {
  left: 8,
  right: [{ label: 'B', code: 'Enter', name: 'Enter' }, { label: 'A', code: 'Space', name: 'Space' }],
  show: 'keys', letters: true, repeat: true,
};

const STYLE = `
#swarm-pad,#swarm-pad *{box-sizing:border-box;margin:0;padding:0;font:800 15px system-ui,sans-serif;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;touch-action:none}
#swarm-pad{position:fixed;inset:auto 0 0 0;z-index:2147483647;pointer-events:none;color:#fff;display:flex;flex-direction:column;gap:8px;padding:0 max(12px,env(safe-area-inset-right)) max(12px,env(safe-area-inset-bottom)) max(12px,env(safe-area-inset-left))}
#swarm-pad .row{display:flex;align-items:flex-end;justify-content:space-between;gap:12px}
#swarm-pad .side{display:flex;align-items:flex-end;gap:10px;pointer-events:auto}
#swarm-pad .side.many{flex-wrap:wrap;justify-content:center;max-width:150px}
#swarm-pad .mid{display:flex;justify-content:center;gap:8px}
#swarm-pad .mid button{pointer-events:auto}
#swarm-pad button{appearance:none;border:2px solid rgba(255,255,255,.55);background:rgba(20,20,28,.55);color:inherit;border-radius:999px;min-width:68px;height:68px;padding:0 12px;display:grid;place-items:center}
#swarm-pad button.wide{min-width:104px}
#swarm-pad button.on{background:rgba(250,204,21,.85);border-color:#fff;color:#111}
#swarm-pad button.chip{min-width:0;height:30px;padding:0 12px;font-size:12px;font-weight:700;background:rgba(20,20,28,.7)}
#swarm-pad .stick{position:relative;width:136px;height:136px;border-radius:50%;border:2px solid rgba(255,255,255,.55);background:rgba(20,20,28,.55)}
#swarm-pad .stick i{position:absolute;inset:0;display:grid;place-items:center;font-style:normal;font-size:13px;opacity:.75;pointer-events:none}
#swarm-pad .stick i:nth-child(1){inset:6px 0 auto 0}#swarm-pad .stick i:nth-child(2){inset:0 6px 0 auto}#swarm-pad .stick i:nth-child(3){inset:auto 0 6px 0}#swarm-pad .stick i:nth-child(4){inset:0 auto 0 6px}
#swarm-pad .stick b{position:absolute;left:50%;top:50%;width:56px;height:56px;margin:-28px 0 0 -28px;border-radius:50%;background:rgba(255,255,255,.8);pointer-events:none}
#swarm-pad.off .row{display:none}
@media (orientation:landscape){#swarm-pad:not(.off) .mid{position:fixed;top:8px;left:12px}}
`;

/** The script that draws the controls. It names nothing outside itself, so it can go ahead of any page. */
export function touchPadScript(layout: PadLayout): string {
  return `(() => {
  const PAD = ${JSON.stringify(layout)}, KEYS = ${JSON.stringify(PAD_KEYS)}, ROOM = ${PAD_ROOM};
  const ARROWS = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'], LETTERS = ['KeyW', 'KeyD', 'KeyS', 'KeyA'];
  const listen = EventTarget.prototype.addEventListener;
  const on = (target, types, fn, how) => { for (const type of types.split(' ')) target.addEventListener(type, fn, how); };
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  let root = null, shown = false, asked = false, letters = false, usesKeys = false;
  const held = new Map();
  const fire = (type, code, repeat) => {
    const [key, keyCode] = KEYS[code];
    (document.activeElement || document.body || document).dispatchEvent(new KeyboardEvent(type, { key, code, keyCode, which: keyCode, repeat: !!repeat, bubbles: true, cancelable: true, composed: true }));
  };
  const press = (code) => {
    if (held.has(code)) return;
    fire('keydown', code);
    held.set(code, PAD.repeat ? setTimeout(() => { held.set(code, setInterval(() => fire('keydown', code, true), 70)); }, 380) : 0);
  };
  const release = (code) => {
    if (!held.has(code)) return;
    clearTimeout(held.get(code)); clearInterval(held.get(code)); held.delete(code);
    fire('keyup', code);
  };
  const releaseAll = () => { for (const code of [...held.keys()]) release(code); };
  /** A touch here makes no click, since the controls keep touches from scrolling the page. A switch or a keyboard makes only the click. */
  const tap = (e, fn) => { on(e, 'pointerup', fn); on(e, 'click', (ev) => { if (ev.detail === 0) fn(); }); };
  function button(b) {
    const e = make('button', b.wide ? 'wide' : '', b.label);
    e.type = 'button'; e.setAttribute('aria-label', b.name);
    const up = () => { e.classList.remove('on'); release(b.code); };
    on(e, 'pointerdown', (ev) => { try { e.setPointerCapture(ev.pointerId); } catch {} e.classList.add('on'); press(b.code); });
    on(e, 'pointerup pointercancel lostpointercapture', up);
    // For a switch or a keyboard, which send no pointer.
    on(e, 'click', (ev) => { if (ev.detail === 0) { press(b.code); release(b.code); } });
    return e;
  }
  function stick(ways) {
    const e = make('div', 'stick'), knob = make('b');
    e.setAttribute('role', 'group'); e.setAttribute('aria-label', 'Direction stick');
    for (const arrow of ['▲', '▶', '▼', '◀']) e.append(make('i', '', arrow));
    e.append(knob);
    let finger = null, down = [];
    const set = (next) => {
      for (const code of down) if (!next.includes(code)) release(code);
      for (const code of next) if (!down.includes(code)) press(code);
      down = next;
    };
    const aim = (ev) => {
      const box = e.getBoundingClientRect(), r = box.width / 2;
      let dx = ev.clientX - box.left - r, dy = ev.clientY - box.top - r;
      const far = Math.hypot(dx, dy), reach = r - 28;
      if (far > reach) { dx *= reach / far; dy *= reach / far; }
      knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      if (far < r * 0.22) return set([]);
      const keys = letters ? LETTERS : ARROWS, turn = Math.atan2(dx, -dy);
      if (ways === 4) return set([keys[(Math.round(turn / (Math.PI / 2)) + 4) % 4]]);
      const part = (Math.round(turn / (Math.PI / 4)) + 8) % 8;
      set(part % 2 ? [keys[(part - 1) / 2], keys[((part + 1) / 2) % 4]] : [keys[part / 2]]);
    };
    const up = (ev) => { if (ev.pointerId !== finger) return; finger = null; knob.style.transform = ''; set([]); };
    on(e, 'pointerdown', (ev) => { if (finger !== null) return; finger = ev.pointerId; try { e.setPointerCapture(finger); } catch {} aim(ev); });
    on(e, 'pointermove', (ev) => { if (ev.pointerId === finger) aim(ev); });
    on(e, 'pointerup pointercancel lostpointercapture', up);
    return e;
  }
  function room() {
    if (!PAD.room) return;
    const upright = innerHeight >= innerWidth;
    document.documentElement.style.setProperty('--pad', shown && upright ? ROOM + 'px' : '0px');
  }
  function build() {
    if (root || !document.body) return;
    const style = make('style', '', ${JSON.stringify(STYLE)});
    root = make('div'); root.id = 'swarm-pad';
    const row = make('div', 'row'), left = make('div', 'side'), mid = make('div', 'mid'), right = make('div', 'side');
    if (Array.isArray(PAD.left)) left.append(...PAD.left.map(button)); else left.append(stick(PAD.left));
    right.append(...PAD.right.map(button));
    const toggle = make('button', 'chip'); toggle.type = 'button';
    tap(toggle, () => { asked = true; show(!shown); });
    root.toggle = toggle;
    if (PAD.letters) {
      const swap = make('button', 'chip', 'Keys: arrows'); swap.type = 'button'; swap.setAttribute('aria-label', 'Switch the stick between the arrow keys and W A S D');
      tap(swap, () => { releaseAll(); letters = !letters; swap.textContent = letters ? 'Keys: WASD' : 'Keys: arrows'; });
      root.swap = swap; mid.append(swap);
    }
    for (const side of [left, right]) if (side.children.length > 2) side.classList.add('many');
    mid.append(toggle); row.append(left, right); root.append(mid, row);
    // A touch on the controls is not a touch on the game.
    on(root, 'pointerdown pointermove pointerup pointercancel mousedown mouseup mousemove touchstart touchmove touchend touchcancel click dblclick contextmenu', (ev) => {
      ev.stopPropagation();
      if (ev.type === 'contextmenu' || (ev.type.startsWith('touch') && ev.cancelable)) ev.preventDefault();
    }, { passive: false });
    document.head.append(style); document.body.append(root);
  }
  function show(yes) {
    build();
    if (!root) return;
    shown = yes;
    if (!yes) releaseAll();
    // A page that names no width is drawn far wider than the phone and shrunk: the controls keep their size under a thumb.
    root.style.zoom = String(Math.min(4, innerWidth / Math.min(innerWidth, screen.width || innerWidth)));
    root.classList.toggle('off', !yes);
    root.toggle.textContent = yes ? 'Hide controls' : 'Show controls';
    if (root.swap) root.swap.style.display = yes ? '' : 'none';
    room();
  }
  /** Shown by themselves only until the player has said otherwise. */
  const offer = () => { if (!asked) show(PAD.show === 'touch' || usesKeys); };
  const byTouch = () => matchMedia('(pointer: coarse)').matches;
  let offered = false;
  const start = () => { if (offered) return; offered = true; offer(); };
  const ready = () => { if (byTouch()) start(); else on(window, 'touchstart', start, { capture: true, passive: true }); };
  if (PAD.show === 'keys') {
    // Called before the game's own scripts, so that it is known whether the game reads the keyboard.
    EventTarget.prototype.addEventListener = function (type, ...rest) {
      if (!usesKeys && /^key(down|up|press)$/.test(type)) { usesKeys = true; if (offered) offer(); }
      return listen.call(this, type, ...rest);
    };
    on(window, 'load', () => {
      if (usesKeys) return;
      usesKeys = [window, document, document.body].some((t) => t && (t.onkeydown || t.onkeyup || t.onkeypress));
      if (usesKeys && offered) offer();
    });
  }
  on(window, 'resize', room);
  on(window, 'blur', releaseAll);
  if (document.body) ready(); else on(document, 'DOMContentLoaded', ready);
})();`;
}

/** A member's game with the controls ahead of everything in it. The game itself is not changed or stored this way. */
export const withTouchPad = (html: string, layout: PadLayout = MEMBER_PAD): string => `<script>${touchPadScript(layout)}</script>${html}`;
