import { likeStorage } from './likeStorage.mjs';
import { speak, type Line } from './wire';

/** What the page changes: `value` is null for what goes, and `key` when all of it does. */
export interface LocalAsk { n: number; key: string | null; value: string | null }
export type LocalAnswer =
  | { say: 'all'; kept: [string, string][] }
  /** Somebody else changed it: the engine, or another window. */
  | { say: 'changed'; key: string | null; value: string | null }
  /** The change `n` is in. One that could not be kept comes with what there is instead. */
  | { say: 'kept'; n: number; instead?: [string, string][] };

/**
 * localStorage for SWARM's page where SwarmOS's node keeps it (os/node/src/localDoor.ts). Reading it can't wait, so the page has
 * a copy, and both tell each other what changes. Resolves once the copy is there, and the page must not start before.
 */
export function remoteLocalStorage(line: Line): Promise<Storage> {
  const kept = new Map<string, string>();
  /** The newest change of each key that the node has not seen yet. News from before it is old. */
  const mine = new Map<string, number>();
  let cleared = 0;
  let last = 0;
  let over = false;
  let say: (said: LocalAsk) => void = () => {};

  const tell = (key: string | null, oldValue: string | null, newValue: string | null) =>
    window.dispatchEvent(Object.assign(new Event('storage'), { key, oldValue, newValue, storageArea: storage, url: location.href }));
  const take = (key: string, value: string | null) => {
    const before = kept.get(key) ?? null;
    if (before === value) return;
    if (value === null) kept.delete(key); else kept.set(key, value);
    tell(key, before, value);
  };
  const storage = likeStorage(kept, (key, value) => {
    // Better than taking what would be gone at the next start.
    if (over) throw new DOMException('SwarmOS\'s node does not answer', 'InvalidStateError');
    const n = ++last;
    if (key === null) { cleared = n; mine.clear(); } else mine.set(key, n);
    say({ n, key, value });
  });

  return new Promise((resolve, reject) => {
    const hear = (said: LocalAnswer) => {
      if (said.say === 'all') {
        for (const [key, value] of said.kept) kept.set(key, value);
        resolve(storage);
      } else if (said.say === 'changed') {
        const { key, value } = said;
        if (cleared) return;
        if (key !== null) { if (!mine.has(key)) take(key, value); return; }
        for (const each of [...kept.keys()]) if (!mine.has(each)) take(each, null);
      } else {
        const { n, instead } = said;
        for (const [key, newest] of mine) if (newest === n) mine.delete(key);
        if (cleared === n) cleared = 0;
        if (!instead) return;
        const now = new Map(instead);
        for (const key of new Set([...kept.keys(), ...now.keys()])) if (!mine.has(key) && !cleared) take(key, now.get(key) ?? null);
      }
    };
    say = speak<LocalAsk, LocalAnswer>(line, hear, (error) => console.error('[local] SwarmOS was not understood:', error));
    line.onEnd(() => {
      over = true;
      reject(new Error('SwarmOS\'s node does not answer'));
    });
  });
}

/** Gives the node entries to keep, and resolves once it has every one. */
export function keepInLocal(line: Line, entries: [string, string][]): Promise<void> {
  return new Promise((resolve, reject) => {
    let left = entries.length;
    const say = speak<LocalAsk, LocalAnswer>(line, (said) => {
      if (said.say !== 'kept') return;
      if (said.instead) reject(new Error('SwarmOS could not keep a setting'));
      else if (--left === 0) resolve();
    }, reject);
    line.onEnd(() => reject(new Error('SwarmOS\'s node does not answer')));
    if (!left) resolve();
    entries.forEach(([key, value], n) => say({ n, key, value }));
  });
}
