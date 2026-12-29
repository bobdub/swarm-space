/**
 * The channels this member has been in: the Brain, a project's universe,
 * meetings and Roleplay games. They are in one at a time; the others wait in the
 * switcher (`ChannelMenu`) to be hopped back into. Kept in memory, so a reload
 * starts with none.
 */
import { useSyncExternalStore } from 'react';
import type { MeetingAddress } from '@/lib/meeting/meetingRoom';
import type { Character } from '@/lib/roleplay/character';
import { ROLEPLAY_PATH } from '@/lib/roleplay/roleplayPath';
import { goQuiet } from './goQuiet';

interface Place {
  /** The place, not its call room: a live room opened inside the Brain is still the Brain. */
  id: string;
  title: string;
  path: string;
}
export type Channel = Place & (
  | { kind: 'brain' | 'project' }
  | { kind: 'meeting'; address: MeetingAddress }
  | { kind: 'game'; character: Character }
);

export const BRAIN_CHANNEL: Channel = { kind: 'brain', id: 'brain', title: 'Brain', path: '/brain' };

export function projectChannel(projectId: string, name?: string): Channel {
  return { kind: 'project', id: `project:${projectId}`, title: name?.trim() || 'Project', path: `/projects/${projectId}/hub` };
}

export function gameChannel(roomId: string, character: Character): Channel {
  return { kind: 'game', id: roomId, title: 'Roleplay', path: ROLEPLAY_PATH, character };
}

const MAX_CHANNELS = 8;

interface State {
  /** Newest first. */
  channels: readonly Channel[];
  /** The one entered last, until the member leaves it for good. */
  currentId: string | null;
  /** Picked in the switcher; its call starts once its page is open (`ChannelHost`). */
  goingTo: Channel | null;
  /** What to ask before a switch away from the current one. */
  warning: string | null;
}

const NONE: State = { channels: [], currentId: null, goingTo: null, warning: null };
let state = NONE;
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
};

export const getChannels = (): State => state;

export function useChannels(): State {
  return useSyncExternalStore(subscribe, getChannels, getChannels);
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** True while another channel's camera and screen may still be on. */
export const comesFromAnother = (id: string): boolean => state.currentId !== null && state.currentId !== id;

/** Called by whatever starts a channel's call, before it does. Coming from another one, the member arrives muted, with camera and screen off. */
export function enterChannel(channel: Channel): void {
  const switched = comesFromAnother(channel.id);
  set({
    channels: [channel, ...state.channels.filter((c) => c.id !== channel.id)].slice(0, MAX_CHANNELS),
    currentId: channel.id,
    goingTo: null,
    warning: switched ? null : state.warning,
  });
  if (switched) goQuiet();
}

/** The member left it for good: it is not offered again. */
export function forgetChannel(id: string): void {
  if (!state.channels.some((c) => c.id === id)) return;
  const current = state.currentId === id;
  set({
    channels: state.channels.filter((c) => c.id !== id),
    currentId: current ? null : state.currentId,
    warning: current ? null : state.warning,
  });
}

/**
 * The channel closed behind the member (a Dragon Master's game ends when they go): there is nothing to hop
 * back into. It stays the one they come from, so the next channel still mutes them.
 */
export function closeChannel(id: string): void {
  if (state.channels.some((c) => c.id === id)) set({ channels: state.channels.filter((c) => c.id !== id) });
}

/** Empties the switcher, except for the channel they are in. */
export function forgetOthers(id: string | null): void {
  set({ channels: state.channels.filter((c) => c.id === id) });
}

export function forgetAllChannels(): void { set(NONE); }

export function goToChannel(channel: Channel): void {
  goQuiet();
  set({ goingTo: channel });
}

export function stopGoing(): void { if (state.goingTo) set({ goingTo: null }); }

export function setSwitchWarning(warning: string | null): void { if (state.warning !== warning) set({ warning }); }
