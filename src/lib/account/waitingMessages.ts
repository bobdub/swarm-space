/**
 * waitingMessages — a hint that direct messages wait on another of the
 * member's devices.
 *
 * Messages go only straight from one own device to another (`messageMirror.ts`).
 * So that a member at one device knows there is something to fetch, each device
 * notes the ids and dates of the last messages it holds. The note travels like
 * any other record of the account: to own devices, or sealed through peers.
 * It holds no words and doesn't say whom a message is from or to.
 */
import { AccountKept } from './accountKept';
import { accountDeviceId } from './deviceId';

/** One device's note. */
interface Held { on: string; at: number; ids: [id: string, sentAt: number][] }
type Notes = Record<string, Held>;

export const IDS_KEPT = 40;
const DEVICES_KEPT = 12;
/** A device that is gone for good must not be waited for forever. */
const KEPT_MS = 28 * 24 * 60 * 60 * 1000;
/** Devices that are connected swap messages by themselves: only what still lacks after this long is waiting. */
export const WAITING_AFTER_MS = 15_000;

const newest = (ids: Held['ids']) => [...ids].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, IDS_KEPT);

function readHeld(raw: unknown): Held | null {
  const h = raw as Partial<Held> | null;
  if (!h || typeof h !== 'object' || typeof h.on !== 'string' || !Number.isFinite(h.at) || !Array.isArray(h.ids)) return null;
  const ids = (h.ids as unknown[]).filter((p): p is [string, number] => Array.isArray(p) && typeof p[0] === 'string' && p[0].length <= 200 && Number.isFinite(p[1]));
  return { on: h.on.slice(0, 40), at: h.at!, ids: newest(ids.map(([id, at]) => [id, at])) };
}

export const heldMessages = new AccountKept<Notes>({
  key: 'swarm-held-messages-v1',
  empty: {},
  read: (raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    return Object.fromEntries(Object.entries(raw).flatMap(([device, h]) => { const held = readHeld(h); return held && device !== '__proto__' ? [[device, held]] : []; }));
  },
  // A device writes only its own note, so of two the later one is right.
  join: (a, b) => {
    const both = { ...a };
    for (const [device, held] of Object.entries(b)) if (!both[device] || held.at > both[device].at) both[device] = held;
    const last = Object.entries(both).sort(([x, m], [y, n]) => n.at - m.at || (x < y ? -1 : 1)).slice(0, DEVICES_KEPT);
    return Object.fromEntries(last);
  },
});

/** "Chrome on your phone", as the member would look for it. */
export function thisDevice(userAgent = globalThis.navigator?.userAgent ?? ''): string {
  const browser = [[/Edg/, 'Edge'], [/OPR\//, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/SamsungBrowser/, 'Samsung Internet'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]
    .find(([sign]) => (sign as RegExp).test(userAgent))?.[1] ?? 'A browser';
  const kind = /iPad|Tablet|Android(?!.*Mobile)/.test(userAgent) ? 'tablet' : /Mobi/.test(userAgent) ? 'phone' : 'computer';
  return `${browser} on your ${kind}`;
}

export class WaitingMessages {
  private shown: string[] = [];
  private readonly listeners = new Set<() => void>();
  private missing = new Map<string, number>();

  constructor(private readonly device: () => string = accountDeviceId, private readonly name: () => string = thisDevice) {}

  /** The devices that hold messages this one lacks. The same list until it changes. */
  now = (): string[] => this.shown;

  subscribe = (heard: () => void): (() => void) => { this.listeners.add(heard); return () => { this.listeners.delete(heard); }; };

  /** Note what this device holds. Says nothing new while the last messages are the same. */
  note(me: string, messages: Iterable<[id: string, sentAt: number]>, now: number): void {
    const id = this.device();
    const ids = newest([...messages]);
    const was = heldMessages.of(me)?.[id];
    if ((was || ids.length === 0) && JSON.stringify(was?.ids ?? []) === JSON.stringify(ids)) return;
    heldMessages.take(me, { [id]: { on: this.name(), at: Math.max(now, (was?.at ?? 0) + 1), ids } });
  }

  /** Look for messages that others hold and this device doesn't. */
  look(me: string, holds: (id: string) => boolean, now: number): void {
    const hidden = hiddenIds(me);
    const missing = new Map<string, number>();
    const on = new Set<string>();
    for (const [device, held] of Object.entries(heldMessages.of(me) ?? {})) {
      if (device === this.device()) continue;
      for (const [id, sentAt] of held.ids) {
        if (hidden.has(id) || sentAt < now - KEPT_MS || holds(id)) continue;
        const since = this.missing.get(id) ?? now;
        missing.set(id, since);
        if (now - since >= WAITING_AFTER_MS) on.add(held.on);
      }
    }
    this.missing = missing;
    this.show([...on].sort());
  }

  /** Nobody is signed in, or what this device holds can't be told now. */
  clear(): void { this.missing.clear(); this.show([]); }

  /** The member doesn't want to be told of these. Later messages are told of again. */
  dismiss(me: string): void {
    try { localStorage.setItem(hiddenKey(me), JSON.stringify([...hiddenIds(me), ...this.missing.keys()].slice(-IDS_KEPT * DEVICES_KEPT))); } catch { /* told again on the next look */ }
    this.show([]);
  }

  private show(next: string[]): void {
    if (next.join('|') === this.shown.join('|')) return;
    this.shown = next;
    for (const heard of this.listeners) heard();
  }
}

const hiddenKey = (me: string) => `swarm-held-messages-hidden:${me}`;
function hiddenIds(me: string): Set<unknown> {
  try { const ids: unknown = JSON.parse(localStorage.getItem(hiddenKey(me)) ?? '[]'); return new Set(Array.isArray(ids) ? ids : []); } catch { return new Set(); }
}

export const waitingMessages = new WaitingMessages();
