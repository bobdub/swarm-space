/** talkStore — the villager being held, and the one being talked to. */
import { useSyncExternalStore } from 'react';
import type { TalkLine } from './conversation';

export interface TalkState {
  /** A press on a villager's body, while its ring fills. `x`, `y` are where, in the window. */
  hold: { npcId: string; x: number; y: number; since: number } | null;
  /** The villager in conversation. */
  npcId: string | null;
  /** It is close enough to hear. It goes on with its day, so it may walk off. */
  near: boolean;
  lines: readonly TalkLine[];
  /** `thinking`: about to answer. `quiet`: it had nothing to say to that. */
  mood: 'listening' | 'thinking' | 'quiet';
}

/** How long a villager is held before it answers. */
export const TALK_HOLD_MS = 700;

let state: TalkState = { hold: null, npcId: null, near: true, lines: [], mood: 'listening' };
const listeners = new Set<() => void>();

export const getTalk = (): TalkState => state;

export function setTalk(next: Partial<TalkState>): void {
  if ((Object.keys(next) as Array<keyof TalkState>).every((k) => next[k] === state[k])) return;
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useTalk = (): TalkState => useSyncExternalStore(subscribe, getTalk, getTalk);
