/**
 * Virtual Hub avatar registry.
 * Add a new avatar by appending an AvatarDefinition to AVATAR_REGISTRY.
 */
import type { JSX } from "react";
import type { InfinityChatMode } from '../brain/infinityChatSettings';
import { rabbitAvatar } from "./avatars/rabbit";
import { dragonAvatar } from "./avatars/dragon";
import { catAvatar } from "./avatars/cat";
import { ravenAvatar } from "./avatars/raven";

export interface AvatarRenderProps {
  scale?: number;
  color?: string;
}

export interface AvatarDefinition {
  id: string;
  name: string;
  description: string;
  unlocked: boolean;
  /** Avatar mass — drives UQRC drift integrator (heavier ⇒ slower). Optional for back-compat. */
  mass?: number;
  render: (props: AvatarRenderProps) => JSX.Element;
  preview: (props: AvatarRenderProps) => JSX.Element;
}

export const AVATAR_REGISTRY: AvatarDefinition[] = [
  rabbitAvatar,
  catAvatar,
  dragonAvatar,
  ravenAvatar,
  // Future avatars: { id: 'fox', ... }, { id: 'owl', ... }
];

export const DEFAULT_AVATAR_ID = "rabbit";
/** Fallback avatar mass for unknown ids (matches the legacy 'human' default). */
export const DEFAULT_AVATAR_MASS = 1.8;

/** Registry-driven avatar mass. Bridges AvatarDefinition → physics.getAvatarMass. */
export function getAvatarMassFromId(id: string | null | undefined): number {
  if (!id) return DEFAULT_AVATAR_MASS;
  const def = AVATAR_REGISTRY.find((a) => a.id === id);
  return def?.mass ?? DEFAULT_AVATAR_MASS;
}

export function getAvatarById(id: string | null | undefined): AvatarDefinition {
  if (!id) return AVATAR_REGISTRY[0];
  return AVATAR_REGISTRY.find((a) => a.id === id) ?? AVATAR_REGISTRY[0];
}

export interface VirtualHubPrefs {
  avatarId: string;
  audioInputId?: string;
  audioOutputId?: string;
  /** Whether Infinity speaks its chat replies via Web Speech API. */
  infinityVoice?: boolean;
  /** Explicit opt-in to Infinity replies; absent means off. */
  infinityChatMode?: InfinityChatMode;
  /** Guest choice is isolated from member participation preferences. */
  guestInfinityChatMode?: InfinityChatMode;
  /** Bird chirp when someone else's Brain chat message arrives; absent means on. */
  chatChirp?: boolean;
  /** Dragon roar when a new inbox notification arrives; absent means on. */
  notificationRoar?: boolean;
}

const PREFS_KEY = "swarm-virtual-hub-prefs";

export function loadHubPrefs(): VirtualHubPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { avatarId: DEFAULT_AVATAR_ID };
    const parsed = JSON.parse(raw) as VirtualHubPrefs;
    return { avatarId: parsed.avatarId || DEFAULT_AVATAR_ID, ...parsed };
  } catch {
    return { avatarId: DEFAULT_AVATAR_ID };
  }
}

export function saveHubPrefs(prefs: Partial<VirtualHubPrefs>): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...loadHubPrefs(), ...prefs }));
  } catch {
    /* ignore */
  }
}

/** Window event fired whenever the active avatar changes at runtime. */
export const AVATAR_CHANGED_EVENT = "swarm-avatar-changed";

/**
 * Switch the active avatar in-place (no reload). Persists to hub prefs and
 * notifies every live listener so the world mesh, mass and peer presence
 * can all follow the new form.
 */
export function setActiveAvatarId(avatarId: string): void {
  const prefs = loadHubPrefs();
  if (prefs.avatarId === avatarId) return;
  saveHubPrefs({ ...prefs, avatarId });
  try {
    window.dispatchEvent(new CustomEvent(AVATAR_CHANGED_EVENT, { detail: { avatarId } }));
  } catch {
    /* non-browser context */
  }
}

/** Subscribe to runtime avatar changes. Returns an unsubscribe fn. */
export function subscribeAvatarChange(cb: (avatarId: string) => void): () => void {
  const handler = (e: Event) => {
    const id = (e as CustomEvent<{ avatarId?: string }>).detail?.avatarId;
    if (typeof id === "string") cb(id);
  };
  try {
    window.addEventListener(AVATAR_CHANGED_EVENT, handler);
    return () => window.removeEventListener(AVATAR_CHANGED_EVENT, handler);
  } catch {
    return () => {};
  }
}