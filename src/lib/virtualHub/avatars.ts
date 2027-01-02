/**
 * Virtual Hub avatar registry.
 * Add a new avatar by appending an AvatarDefinition to AVATAR_REGISTRY.
 */
import type { JSX } from "react";
import { AccountValue } from '@/lib/account/accountValue';
import type { InfinityChatMode } from '../brain/infinityChatSettings';
import { rabbitAvatar } from "./avatars/rabbit";
import { dragonAvatar } from "./avatars/dragon";
import { catAvatar } from "./avatars/cat";
import { ravenAvatar } from "./avatars/raven";
import { lordAvatar } from "./avatars/lord";
import { pirateAvatar } from "./avatars/pirate";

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
  lordAvatar,
  pirateAvatar,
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

/**
 * What belongs to the account and is the same on a member's devices
 * (`account/recordKinds.ts`). The rest stays with the browser: microphones and
 * speakers, sounds, and what a guest chose.
 */
export type AccountHubPrefs = Pick<VirtualHubPrefs, "infinityVoice" | "infinityChatMode"> & { avatarId?: string };
const ACCOUNT_FIELDS = ["avatarId", "infinityVoice", "infinityChatMode"] as const;
/** What the way into the Brain fills in by itself. */
const UNCHOSEN: AccountHubPrefs = { avatarId: DEFAULT_AVATAR_ID, infinityVoice: true };

export function isAccountHubPref(field: string, value: unknown): boolean {
  if (field === "avatarId") return typeof value === "string" && value.length > 0 && value.length <= 100;
  if (field === "infinityVoice") return typeof value === "boolean";
  return field === "infinityChatMode" && (value === "off" || value === "audio" || value === "text");
}

/** Cut these prefs in two: what goes with the account, and what stays. */
function split(prefs: Partial<VirtualHubPrefs>): { mine: AccountHubPrefs; here: Partial<VirtualHubPrefs> } {
  const { avatarId, infinityVoice, infinityChatMode, ...here } = prefs;
  const mine = Object.entries({ avatarId, infinityVoice, infinityChatMode }).filter(([field, value]) => isAccountHubPref(field, value));
  return { mine: Object.fromEntries(mine) as AccountHubPrefs, here };
}

function browserPrefs(): Partial<VirtualHubPrefs> {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as Partial<VirtualHubPrefs> | null;
    return raw && typeof raw === "object" ? raw : {};
  } catch { return {}; }
}

const accountPrefs = new AccountValue<AccountHubPrefs>({
  key: `${PREFS_KEY}-of`,
  parse: (raw) => split((raw ?? {}) as Partial<VirtualHubPrefs>).mine,
  // They were kept among the browser's.
  legacy: () => {
    const { mine, here } = split(browserPrefs());
    if (Object.keys(mine).length === 0) return undefined;
    localStorage.setItem(PREFS_KEY, JSON.stringify(here));
    return mine;
  },
});

export function loadHubPrefs(): VirtualHubPrefs {
  const { avatarId, ...mine } = accountPrefs.get();
  return { ...split(browserPrefs()).here, ...mine, avatarId: avatarId || DEFAULT_AVATAR_ID };
}

export function saveHubPrefs(prefs: Partial<VirtualHubPrefs>): void {
  const { mine, here } = split(prefs);
  try {
    if (Object.keys(here).length > 0) localStorage.setItem(PREFS_KEY, JSON.stringify({ ...split(browserPrefs()).here, ...here }));
  } catch {
    /* ignore */
  }
  // Going in with what was offered is no choice: a new device must not turn the member into a rabbit everywhere.
  const held = accountPrefs.get();
  const chosen = Object.fromEntries(ACCOUNT_FIELDS
    .filter((field) => mine[field] !== undefined && mine[field] !== (held[field] ?? UNCHOSEN[field]))
    .map((field) => [field, mine[field]])) as AccountHubPrefs;
  if (Object.keys(chosen).length > 0) accountPrefs.set({ ...held, ...chosen });
}

/** What this account chose; null when nothing is stored here. */
export const accountHubPrefsOf = (userId: string): AccountHubPrefs | null => accountPrefs.of(userId);

/** Take one choice from another of the account's devices. A scene that is open follows it. */
export function takeAccountHubPref(userId: string, field: string, value: unknown): void {
  if (!isAccountHubPref(field, value)) return;
  const before = loadHubPrefs().avatarId;
  accountPrefs.put(userId, { ...accountPrefs.of(userId), [field]: value });
  const { avatarId } = loadHubPrefs();
  if (avatarId !== before) announceAvatar(avatarId);
}

/** Told when what the account chose changes, here or on the member's other device, or somebody else signs in. */
export const subscribeAccountHubPrefs = accountPrefs.subscribe;

/** Window event fired whenever the active avatar changes at runtime. */
export const AVATAR_CHANGED_EVENT = "swarm-avatar-changed";

/**
 * Switch the active avatar in-place (no reload). Persists to hub prefs and
 * notifies every live listener so the world mesh, mass and peer presence
 * can all follow the new form.
 */
export function setActiveAvatarId(avatarId: string): void {
  if (loadHubPrefs().avatarId === avatarId) return;
  saveHubPrefs({ avatarId });
  announceAvatar(avatarId);
}

function announceAvatar(avatarId: string): void {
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