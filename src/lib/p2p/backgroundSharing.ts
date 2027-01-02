/**
 * Whether this device gives its files to others while nobody has Swarm Browser open.
 *
 * Swarm Browser can go on without a window: SwarmOS starts it that way, and closing the last window can leave it running
 * (desktop/src/keepSharing.cjs). The person decides there whether files are shared then, and how fast and how much. With a
 * window open, and everywhere else, sharing is as it always was and nothing here is counted.
 */

/** Swarm Browser's own address, which only the app answers (desktop/src/connection.cjs). */
const APP_ORIGIN = 'https://swarm.localhost';
/** `swarm://local/sharing` (desktop/src/keepSharing.cjs). */
const ASK = '/?local=sharing';
/** Said by the app when the window goes or comes back, and when the choice changes. */
const CHANGED = 'swarm:sharing';
const USED_KEY = 'swarm-background-upload';
const TRY_AGAIN_MS = 200;
const GB = 1e9;

export interface SharingChoice {
  /** Files are shared while no window is open. Off until the person chooses it. */
  on: boolean;
  /** Most megabytes a second then, or 0 for no limit. */
  speed: number;
  /** Most gigabytes a calendar month then, or 0 for no limit. */
  data: number;
}

interface AppSharing extends SharingChoice {
  /** No window is open. */
  out: boolean;
  /** SwarmOS runs this app as its node, whatever is chosen here. */
  node: boolean;
}

/** Null where there is no such app. `asking` until the app has answered: nothing is shared before it is known. */
let app: AppSharing | null = null;
let asking = false;
/** When the next piece may leave, at the chosen speed. */
let nextAt = 0;
/** Most megabytes a second for as long as the computer is busy, or 0 (os/node/src/pace.ts). */
let pace = 0;
const listeners = new Set<() => void>();

const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

function read(said: unknown): AppSharing | null {
  const { on, speed, data, out, node } = (said ?? {}) as Partial<AppSharing>;
  return typeof on === 'boolean' && typeof out === 'boolean' && typeof node === 'boolean' && isAmount(speed) && isAmount(data)
    ? { on, speed, data, out, node }
    : null;
}

function take(said: AppSharing | null): void {
  app = said;
  asking = false;
  nextAt = 0;
  for (const listener of [...listeners]) listener();
}

/** This device's own count, by this device's own calendar. */
const month = () => new Date().toISOString().slice(0, 7);

/** Bytes sent this month while no window was open. */
export function sentThisMonth(): number {
  try {
    const kept = JSON.parse(localStorage.getItem(USED_KEY) ?? 'null') as { month?: unknown; bytes?: unknown } | null;
    return kept?.month === month() && isAmount(kept.bytes) ? kept.bytes : 0;
  } catch { return 0; }
}

const hasRoom = (bytes: number) => !app?.data || sentThisMonth() + bytes <= app.data * GB;

/** Whether files are shared right now. */
export const sharesFiles = (): boolean => !asking && (!app?.out || (app.on && hasRoom(1)));

/** SwarmOS's node mines nothing while nobody has the browser open. */
export const minesNow = (): boolean => !asking && !(app?.out && app.node);

/** SwarmOS's node gives files more slowly while the computer is busy, also with a window open. 0 gives the full speed back. */
export function setPace(speed: number): void {
  if (!speed) nextAt = 0;
  pace = speed;
}

/** Whether `bytes` may leave now. A yes counts them, so they have to be sent. */
export function mayShare(bytes: number): boolean {
  if (!sharesFiles()) return false;
  const now = Date.now();
  const isCounted = Boolean(app?.out);
  if (now < nextAt || (isCounted && !hasRoom(bytes))) return false;
  const speed = Math.min((isCounted && app?.speed) || Infinity, pace || Infinity);
  if (speed < Infinity) nextAt = now + bytes / (speed * 1000);
  if (!isCounted) return true;
  try { localStorage.setItem(USED_KEY, JSON.stringify({ month: month(), bytes: sentThisMonth() + bytes })); } catch { /* storage is full */ }
  return true;
}

/**
 * As `mayShare`, but waits for its turn. Says no in time for the asker to try somebody else. A text counts as the bytes it
 * is sent as, which are more than its characters in many languages.
 */
export async function waitToShare(what: number | string, withinMs = 7_000): Promise<boolean> {
  const bytes = typeof what === 'string' ? new TextEncoder().encode(what).length : what;
  const until = Date.now() + withinMs;
  while (!mayShare(bytes)) {
    if (!sharesFiles() || (app?.out && !hasRoom(bytes)) || Date.now() >= until) return false;
    await new Promise((resolve) => setTimeout(resolve, TRY_AGAIN_MS));
  }
  return true;
}

/** What was chosen, or null where there is nothing to choose. */
export const sharingChoice = (): Readonly<AppSharing> | null => app;

export function onSharingChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Saves a choice in the app. Throws when it was not taken. */
export async function chooseSharing(choice: Partial<SharingChoice>): Promise<void> {
  const res = await fetch(ASK, { method: 'POST', cache: 'no-store', redirect: 'error', body: JSON.stringify(choice) });
  const said = res.ok ? read(await res.json()) : null;
  if (!said) throw new Error('Swarm Browser did not save it');
  take(said);
}

/** Asks the app once, and listens to it from then on. Elsewhere this does nothing. */
export async function startBackgroundSharing(): Promise<void> {
  if (window.location.origin !== APP_ORIGIN) return;
  asking = true;
  window.addEventListener(CHANGED, (event) => {
    const said = read((event as CustomEvent<unknown>).detail);
    if (said) take(said);
  });
  let said: AppSharing | null = null;
  try {
    const res = await fetch(ASK, { cache: 'no-store' });
    said = res.ok ? read(await res.json()) : null;
  } catch { /* an app from before this answers with its page */ }
  // What the app said meanwhile is newer.
  if (asking) take(said);
}
