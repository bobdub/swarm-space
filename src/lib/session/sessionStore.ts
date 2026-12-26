/**
 * sessionStore — the single source of truth for "who is signed in".
 *
 * Why this exists:
 *  - `useAuth` and `useAuthReady` each ran their own restore and cached their
 *    own answer, so two parts of the same page could disagree.
 *  - A blocked / slow IndexedDB made restore return `null`, which the app read
 *    as *signed out* instead of *not known yet* — users were kicked out of a
 *    session they never left, with no retry once the database freed up.
 *
 * The store models three states — `unknown`, `signed-in`, `signed-out` — runs
 * the restore at most once (with bounded retries while storage is unavailable)
 * and keeps every tab in agreement over a BroadcastChannel.
 */

import { networkScoped } from "@/lib/blockchain/network";
import {
  discardGuest,
  getCurrentUser,
  hasChosenGuest,
  hasIntentionalSignOut,
  listRealAccounts,
  reclaimSessionEntry,
  reinforceSession,
  rememberGuestChoice,
  restoreSessionAttempt,
  type UserMeta,
} from "@/lib/auth";
import { isGuestUser } from "@/lib/preview/guestAccess";
import type { AccountChoice } from "./accountRecords";

export type SessionStatus = "unknown" | "signed-in" | "signed-out";

export interface SessionSnapshot {
  status: SessionStatus;
  user: UserMeta | null;
  /** True while storage could not be read and a retry is pending. */
  storageUnavailable: boolean;
  /** Accounts found in this browser that only the person can pick between. Null when there is nothing to ask. */
  choices: AccountChoice[] | null;
}

type Listener = (snapshot: SessionSnapshot) => void;

const CHANNEL_NAME = "swarm-session";
const retryDelay = (attempt: number) => Math.min(8000, 750 * 2 ** attempt);

let snapshot: SessionSnapshot = {
  status: "unknown",
  user: null,
  storageUnavailable: false,
  choices: null,
};

const listeners = new Set<Listener>();
let restorePromise: Promise<SessionSnapshot> | null = null;
let retries = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let channel: BroadcastChannel | null = null;
let wired = false;
/** Another tab cleared this site's storage, as deleting an account does: nothing here may be written back. */
let cleared = false;

function emit(next: SessionSnapshot): void {
  snapshot = next;
  listeners.forEach((l) => {
    try {
      l(next);
    } catch {
      /* ignore listener errors */
    }
  });
}

function setSignedIn(user: UserMeta): void {
  if (!isGuestUser(user)) discardGuest();
  // A guest doesn't answer the question which account is theirs; a member does.
  const choices = isGuestUser(user) ? snapshot.choices : null;
  emit({ status: "signed-in", user, storageUnavailable: false, choices });
}

function setSignedOut(): void {
  emit({ status: "signed-out", user: null, storageUnavailable: false, choices: null });
}

function setUnknown(storageUnavailable: boolean): void {
  emit({ status: "unknown", user: null, storageUnavailable, choices: null });
}

function getChannel(): BroadcastChannel | null {
  if (channel) return channel;
  if (typeof BroadcastChannel === "undefined") return null;
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
  } catch {
    channel = null;
  }
  return channel;
}

/**
 * True when a guest was written over the member who is signed in here, and
 * was thrown out again. Not after a sign-out or an account deletion elsewhere.
 */
function keptMember(): boolean {
  const member = snapshot.user;
  if (!member || isGuestUser(member) || !isGuestUser(getCurrentUser())) return false;
  if (hasIntentionalSignOut() || cleared) return false;
  reclaimSessionEntry(member);
  return true;
}

/** Re-read localStorage and publish whatever it says. */
function syncFromStorage(): void {
  if (keptMember()) return;
  const user = getCurrentUser();
  if (user && (!isGuestUser(user) || user.id === snapshot.user?.id)) {
    setSignedIn(user);
    return;
  }
  if (!user && hasIntentionalSignOut()) {
    setSignedOut();
    return;
  }
  // The entry vanished without an explicit sign-out, or another tab wrote a
  // guest: ask storage rather than believing either.
  restorePromise = null;
  retries = 0;
  setUnknown(false);
  void ensureSessionRestore();
}

function scheduleRetry(): void {
  // Without end: giving up would mean calling somebody signed out, or a guest, unasked.
  if (retryTimer) return;
  const delay = retryDelay(retries);
  retries += 1;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    restorePromise = null;
    void ensureSessionRestore();
  }, delay);
}

function wireGlobalListeners(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;

  window.addEventListener("user-login", () => {
    if (keptMember()) return;
    const user = getCurrentUser();
    if (user) {
      cleared = false;
      setSignedIn(user);
      getChannel()?.postMessage({ type: "signed-in", userId: user.id });
    }
  });

  window.addEventListener("user-logout", () => {
    setSignedOut();
    getChannel()?.postMessage({ type: "signed-out" });
  });

  window.addEventListener("storage", (e) => {
    if (e.key === null) cleared = true;
    if (e.key === networkScoped("me") || e.key === networkScoped("session-signed-out")) syncFromStorage();
  });

  // The local database became reachable after a failed attempt: try again at
  // once. An attempt still running is waiting for this same database.
  window.addEventListener("db-upgrade-resolved", () => {
    if (snapshot.status === "unknown" && snapshot.storageUnavailable) {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      restorePromise = null;
      void ensureSessionRestore();
    }
  });

  const ch = getChannel();
  if (ch) {
    ch.onmessage = () => syncFromStorage();
  }
}

/**
 * Resolve the session exactly once per page load (retrying while local
 * storage is unavailable). Safe to call from anywhere.
 */
export function ensureSessionRestore(): Promise<SessionSnapshot> {
  wireGlobalListeners();
  if (restorePromise) return restorePromise;

  // Fast path — the quick session entry is intact.
  // A guest entry may be standing in front of a member's account, so storage
  // is always asked before one is believed.
  const current = getCurrentUser();
  if (current && !isGuestUser(current)) {
    setSignedIn(current);
    restorePromise = Promise.resolve(snapshot);
    void reinforceSession();
    return restorePromise;
  }

  // The user signed out on purpose; never silently restore them.
  if (hasIntentionalSignOut() && !current) {
    setSignedOut();
    restorePromise = Promise.resolve(snapshot);
    return restorePromise;
  }

  restorePromise = restoreSessionAttempt()
    .then((result) => {
      // Guest entry or login can complete while durable restoration is still
      // resolving. Its stale 'none' result must not erase the new session.
      const current = getCurrentUser();
      if (result.status === "choose" && (!current || isGuestUser(current))) {
        emit({
          status: current ? "signed-in" : "signed-out",
          user: current,
          storageUnavailable: false,
          choices: result.accounts,
        });
        return snapshot;
      }
      if (result.status === "restored" && (!current || isGuestUser(current))) {
        setSignedIn(result.user);
        return snapshot;
      }
      if (current && (!isGuestUser(current) || result.status === "none")) {
        setSignedIn(current);
        return snapshot;
      }
      if (result.status === "none") {
        setSignedOut();
      } else {
        // 'unavailable' — storage could not be read. Stay `unknown` so the UI
        // shows "restoring", and try again shortly. A guest waits here too.
        setUnknown(true);
        scheduleRetry();
      }
      return snapshot;
    })
    .catch(() => {
      setUnknown(true);
      scheduleRetry();
      return snapshot;
    });

  return restorePromise;
}

/** The person was offered accounts of the original chain and would rather be a guest on this one. */
export function continueAsGuest(): void {
  rememberGuestChoice();
  emit({ ...snapshot, choices: null });
}

/** The person closed the question without picking. They stay signed out, never a guest. */
export function dismissChoices(): void {
  emit({ ...snapshot, choices: null });
}

/** The first resolved snapshot that `accept` agrees to. */
function sessionWhen(accept: (snapshot: SessionSnapshot) => boolean): Promise<SessionSnapshot> {
  return new Promise((resolve) => {
    let stop = () => {};
    let done = false;
    stop = subscribeSession((next) => {
      if (done || next.status === "unknown" || !accept(next)) return;
      done = true;
      stop();
      resolve(next);
    });
    if (done) stop();
  });
}

async function realAccountsWhenReadable(): Promise<UserMeta[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await listRealAccounts();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, retryDelay(attempt)));
    }
  }
}

/**
 * Whether a guest identity may be made now: only when this chain has no real
 * account, signed in or not. Waits for storage however long it is busy. When
 * there is an account, the person is asked to continue with it instead.
 */
export async function guestMayEnter(): Promise<boolean> {
  const { user, choices } = await sessionWhen(() => true);
  if (user) return false;
  if (!choices) {
    const accounts = await realAccountsWhenReadable();
    if (getCurrentUser()) return false;
    if (accounts.length === 0) return true;
    emit({ ...snapshot, choices: accounts.map((account) => ({ user: account, original: false })) });
  }
  const answered = await sessionWhen((next) => !!next.user || !next.choices);
  return !answered.user && hasChosenGuest();
}

export function getSessionSnapshot(): SessionSnapshot {
  return snapshot;
}

export function subscribeSession(listener: Listener): () => void {
  wireGlobalListeners();
  listeners.add(listener);
  try {
    listener(snapshot);
  } catch {
    /* ignore */
  }
  void ensureSessionRestore();
  return () => {
    listeners.delete(listener);
  };
}

/** Test-only reset. */
export function __resetSessionStoreForTests(): void {
  snapshot = { status: "unknown", user: null, storageUnavailable: false, choices: null };
  restorePromise = null;
  retries = 0;
  cleared = false;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  listeners.clear();
}
