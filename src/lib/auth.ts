// Local authentication and identity management

import { entityOrigin, isEntityOrigin, markEntity, type EntityOrigin } from "@/lib/agents/citizenship/gateState";
import { networkScoped } from "@/lib/blockchain/network";
import { type Passphrase, genIdentityKeyPair, wrapPrivateKey, unwrapPrivateKey, computeUserId, arrayBufferToBase64, base64ToArrayBuffer } from "./crypto";
import { put, get, getAll, remove } from "./store";
import { awardGenesisCredits } from "./credits";
import { vault, type SealedValue } from "./crypto/memoryVault";
import { setFeatureFlag } from "../config/featureFlags";
import { updateConnectionState, type NetworkMode } from "./p2p/connectionState";
import { stopGuestMode, isGuestUser } from './preview/guestMode';
import {
  isLocalAccountMeta, LAST_ACTIVE_META_KEY, listOriginalAccounts, RETIRED_META_PREFIX, signedOutOfOriginal,
  WALLET_LOCK_WRAP_PREFIX, type AccountChoice,
} from "./session/accountRecords";

export interface UserMeta {
  id: string;
  username: string;
  displayName?: string;
  publicKey: string;
  wrappedKeyRef: string;
  createdAt: string;
  profile?: {
    bio?: string;
    avatarRef?: string;
    bannerRef?: string;
  };
  /** An entity's alone: where it came from. Goes with the account into every backup, so its gate goes too. */
  entity?: EntityOrigin;
}

export interface WrappedKey {
  wrapped: string;
  salt: string | null;
  iv: string | null;
  rawStored?: boolean;
}

/** In-memory vault-sealed private key (never stored as plaintext in heap) */
let sealedPrivateKey: SealedValue | null = null;
let sealedPrivateKeyOwner: string | null = null;

// ── Tab-session persistence ─────────────────────────────────────────────────
// A page refresh wipes the in-memory vault, which used to leave a signed-in
// user "locked" until they re-entered their passphrase. The unlocked key is
// therefore ALSO sealed under a tab-session AES-GCM wrapping key kept in
// sessionStorage: it survives refreshes within the tab, is cleared when the
// tab closes or the user signs out, and is only ever restored for the account
// that is currently signed in. Trade-off, stated honestly: a browser
// extension with page access could read sessionStorage, so this is a softer
// boundary than the pure in-memory seal.

const SESSION_WRAP_KEY = networkScoped("swarm-session-wrap");
const SESSION_SEALED_KEY = networkScoped("swarm-session-sealed");

interface SessionSealedRecord {
  userId: string;
  sealed: SealedValue;
}

let sessionWrapKey: CryptoKey | null = null;

async function getSessionWrapKey(): Promise<CryptoKey> {
  if (sessionWrapKey) return sessionWrapKey;
  try {
    const stored = sessionStorage.getItem(SESSION_WRAP_KEY);
    if (stored) {
      sessionWrapKey = await crypto.subtle.importKey(
        "jwk",
        JSON.parse(stored),
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      );
      return sessionWrapKey;
    }
  } catch {
    /* fall through and mint a fresh wrapping key */
  }
  const key = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true, // exportable so the JWK can persist in sessionStorage across refresh
    ["encrypt", "decrypt"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", key);
  sessionStorage.setItem(SESSION_WRAP_KEY, JSON.stringify(jwk));
  sessionWrapKey = key;
  return key;
}

async function sealWithSessionKey(privateKey: string, userId: string): Promise<void> {
  const key = await getSessionWrapKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(privateKey),
  );
  const record: SessionSealedRecord = {
    userId,
    sealed: {
      ciphertext: arrayBufferToBase64(cipherBuf),
      iv: arrayBufferToBase64(iv.buffer as ArrayBuffer),
    },
  };
  sessionStorage.setItem(SESSION_SEALED_KEY, JSON.stringify(record));
}

/** Restore the unlocked key from the tab-session seal after a page refresh. */
async function restoreFromSessionSeal(): Promise<string | null> {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(SESSION_SEALED_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const record = JSON.parse(raw) as SessionSealedRecord;
    const current = getCurrentUser();
    // Never restore a key for a different account than the active session.
    if (!current || record.userId !== current.id) return null;
    const key = await getSessionWrapKey();
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(base64ToArrayBuffer(record.sealed.iv)) },
      key,
      base64ToArrayBuffer(record.sealed.ciphertext),
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    return null;
  }
}

// ── Device unlock (stays unlocked until the user presses Lock wallet) ────────
// Sealed under a NON-EXTRACTABLE AES-GCM CryptoKey stored in IndexedDB: the
// raw key bytes can never be exported by script; only ciphertext persists.
const DEVICE_SEAL_PREFIX = "wallet-device-seal:";
export const WALLET_LOCK_EVENT = "wallet-lock-changed";

interface DeviceSealRecord { key: CryptoKey; iv: string; ciphertext: string }

async function sealOnDevice(privateKey: string, userId: string): Promise<void> {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const buf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(privateKey));
  const v: DeviceSealRecord = { key, iv: arrayBufferToBase64(iv.buffer as ArrayBuffer), ciphertext: arrayBufferToBase64(buf) };
  await put("meta", { k: DEVICE_SEAL_PREFIX + userId, v });
}

async function restoreFromDeviceSeal(userId: string): Promise<string | null> {
  try {
    const entry = await get<{ k: string; v: DeviceSealRecord }>("meta", DEVICE_SEAL_PREFIX + userId);
    if (!entry?.v?.key) return null;
    const buf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(base64ToArrayBuffer(entry.v.iv)) },
      entry.v.key,
      base64ToArrayBuffer(entry.v.ciphertext),
    );
    return new TextDecoder().decode(buf);
  } catch {
    return null;
  }
}

async function clearDeviceSeal(userId: string): Promise<void> {
  try { await remove("meta", DEVICE_SEAL_PREFIX + userId); } catch { /* ignore */ }
}

async function cacheUnlockedPrivateKey(privateKey: string, userId?: string) {
  const owner = userId ?? getCurrentUser()?.id;
  if (!owner) return;
  try {
    sealedPrivateKey = await vault.seal(privateKey);
    sealedPrivateKeyOwner = owner;
  } catch (error) {
    console.warn("[auth] Unable to vault-seal private key", error);
  }
  try {
    await sealWithSessionKey(privateKey, owner);
  } catch (error) {
    console.warn("[auth] Unable to session-seal private key", error);
  }
  try {
    await sealOnDevice(privateKey, owner);
  } catch (error) {
    console.warn("[auth] Unable to device-seal private key", error);
  }
  try {
    const { rememberColdKeyAddress } = await import("./blockchain/wallets/coldKey");
    await rememberColdKeyAddress(owner, privateKey);
  } catch (error) {
    console.warn("[auth] Unable to save public receiving address", error);
  }
  try { localStorage.removeItem(LOCK_FLAG(owner)); } catch { /* ignore */ }
  try { window.dispatchEvent(new Event(WALLET_LOCK_EVENT)); } catch { /* non-browser */ }
}

function clearUnlockedPrivateKeyCache() {
  const owner = sealedPrivateKeyOwner ?? getCurrentUser()?.id;
  sealedPrivateKey = null;
  sealedPrivateKeyOwner = null;
  try {
    sessionStorage.removeItem(SESSION_SEALED_KEY);
    sessionStorage.removeItem(SESSION_WRAP_KEY);
  } catch { /* ignore */ }
  sessionWrapKey = null;
  if (owner) void clearDeviceSeal(owner);
}

const LOCK_FLAG = (uid: string) => `swarm-wallet-locked:${uid}`;
/** True only when the user pressed Lock wallet on this device. */
export function isWalletExplicitlyLocked(): boolean {
  const owner = getCurrentUser()?.id;
  if (!owner) return false;
  try { return localStorage.getItem(LOCK_FLAG(owner)) === "1"; } catch { return false; }
}

// Optional wallet-only passphrase: the private key wrapped (PBKDF2 + AES-GCM)
// under a passphrase independent of the account passphrase, kept at
// WALLET_LOCK_WRAP_PREFIX + user id.
const LOCK_QUIZ_FLAG = (uid: string) => `swarm-wallet-lock-quiz:${uid}`;

/** Users who already locked before the safety quiz existed are treated as having passed it. */
export function hasPassedWalletLockQuiz(): boolean {
  const owner = getCurrentUser()?.id;
  if (!owner) return false;
  try {
    return localStorage.getItem(LOCK_QUIZ_FLAG(owner)) === "1" || localStorage.getItem(LOCK_FLAG(owner)) === "1";
  } catch { return false; }
}
export function markWalletLockQuizPassed(): void {
  const owner = getCurrentUser()?.id;
  if (!owner) return;
  try { localStorage.setItem(LOCK_QUIZ_FLAG(owner), "1"); } catch { /* ignore */ }
}

export async function hasSeparateWalletPassphrase(): Promise<boolean> {
  const owner = getCurrentUser()?.id;
  if (!owner) return false;
  try { return !!(await get<{ k: string; v: unknown }>("meta", WALLET_LOCK_WRAP_PREFIX + owner))?.v; } catch { return false; }
}

/**
 * Lock the wallet: keeps the account signed in, but signing needs a passphrase again.
 * Pass `separatePassphrase` to require a wallet-only passphrase instead of the account one.
 */
export async function lockWallet(opts: { separatePassphrase?: string } = {}): Promise<void> {
  const owner = getCurrentUser()?.id;
  if (owner) {
    if (opts.separatePassphrase) {
      const pk = await getCachedPrivateKey();
      if (!pk) throw new Error("Unlock the wallet before setting a separate passphrase.");
      const wrapped = await wrapPrivateKey(pk, opts.separatePassphrase);
      await put("meta", { k: WALLET_LOCK_WRAP_PREFIX + owner, v: wrapped });
    } else {
      try { await remove("meta", WALLET_LOCK_WRAP_PREFIX + owner); } catch { /* ignore */ }
    }
  }
  clearUnlockedPrivateKeyCache();
  if (owner) {
    await clearDeviceSeal(owner);
    try { localStorage.setItem(LOCK_FLAG(owner), "1"); } catch { /* ignore */ }
  }
  try { window.dispatchEvent(new Event(WALLET_LOCK_EVENT)); } catch { /* ignore */ }
}

/** Unlock with the wallet passphrase if one was set, otherwise the account passphrase. Throws when wrong. */
export async function unlockWallet(passphrase: string): Promise<void> {
  const owner = getCurrentUser()?.id;
  if (owner) {
    const entry = await get<{ k: string; v: { wrapped: string; salt: string; iv: string } }>("meta", WALLET_LOCK_WRAP_PREFIX + owner).catch(() => null);
    if (entry?.v) {
      const pk = await unwrapPrivateKey(entry.v, passphrase); // throws on wrong passphrase
      await cacheUnlockedPrivateKey(pk, owner);
      return;
    }
  }
  const key = await loginUser(passphrase);
  if (!key) throw new Error("Could not unlock — no account key found on this device.");
}

export async function isWalletUnlocked(): Promise<boolean> {
  return (await getCachedPrivateKey()) != null;
}

/**
 * Retrieve the cached private key — from the in-memory vault first, then from
 * the tab-session seal so a page refresh does not revoke authorization.
 * Returns null if no key is cached for the signed-in account, and for an
 * entity whose founding promise does not hold right now.
 */
export async function getCachedPrivateKey(): Promise<string | null> {
  const id = getCurrentUser()?.id;
  if (entityOrigin(id) && !(await (await import("./agents/citizenship/gate")).mayActNow(id))) return null;
  return readCachedPrivateKey();
}

/**
 * The same without asking an entity's gate. Only for the entity's own word on
 * its promise, which it gives before there is a founding coin to read.
 */
export async function readCachedPrivateKey(): Promise<string | null> {
  const owner = getCurrentUser()?.id;
  if (!owner || hasIntentionalSignOut()) return null;
  if (sealedPrivateKey && sealedPrivateKeyOwner === owner) {
    try {
      const privateKey = await vault.unseal(sealedPrivateKey);
      return getCurrentUser()?.id === owner && !hasIntentionalSignOut() ? privateKey : null;
    } catch (error) {
      console.warn("[auth] Failed to unseal cached private key", error);
      sealedPrivateKey = null;
    }
  }
  if (isWalletExplicitlyLocked()) return null;
  const restored = (await restoreFromSessionSeal()) ?? (await restoreFromDeviceSeal(owner));
  if (getCurrentUser()?.id !== owner || hasIntentionalSignOut()) return null;
  if (restored) {
    try {
      sealedPrivateKey = await vault.seal(restored);
      sealedPrivateKeyOwner = owner;
    } catch { /* non-fatal — the session seal still works next time */ }
  }
  return getCurrentUser()?.id === owner && !hasIntentionalSignOut() ? restored : null;
}

function logAuthError(message: string, error: unknown) {
  console.error(`[auth] ${message}`, error);
}

/**
 * Persist the last active user ID into IndexedDB so we can recover
 * even when localStorage is wiped (cache clear, Brave Shields, etc.)
 */
async function setLastActiveUserId(userId: string | null): Promise<void> {
  try {
    await put("meta", { k: LAST_ACTIVE_META_KEY, v: userId });
  } catch (error) {
    console.warn("[auth] Failed to persist lastActiveUserId", error);
  }
}

async function getLastActiveUserId(): Promise<string | null> {
  try {
    const entry = await get<{ k: string; v: string | null }>("meta", LAST_ACTIVE_META_KEY);
    return entry?.v ?? null;
  } catch {
    return null;
  }
}

// ── Session flags ───────────────────────────────────────────────────────────
// `me` in localStorage is the fast session entry; `meta:lastActiveUserId` in
// IndexedDB is the durable marker; `session-signed-out` records an INTENTIONAL
// sign-out. All three are written through the helpers below so they can never
// drift apart.

const SIGNED_OUT_KEY = networkScoped("session-signed-out");

/** True when the user deliberately signed out on this device. */
export function hasIntentionalSignOut(): boolean {
  try {
    return localStorage.getItem(SIGNED_OUT_KEY) != null;
  } catch {
    return false;
  }
}

function setSignOutMarker(): void {
  try {
    localStorage.setItem(SIGNED_OUT_KEY, new Date().toISOString());
  } catch { /* ignore quota */ }
}

function clearSignOutMarker(): void {
  try {
    localStorage.removeItem(SIGNED_OUT_KEY);
  } catch { /* ignore */ }
}

const GUEST_CHOSEN_KEY = networkScoped("session-guest-chosen");

/** True when the person was offered their accounts and chose to be a guest. Lasts until a member signs in. */
export function hasChosenGuest(): boolean {
  try {
    return localStorage.getItem(GUEST_CHOSEN_KEY) != null;
  } catch {
    return false;
  }
}

export function rememberGuestChoice(): void {
  try {
    localStorage.setItem(GUEST_CHOSEN_KEY, "1");
  } catch { /* ignore quota: they are asked again next time */ }
}

/** Remove everything a guest leaves in this browser: entry, tab flag, keys and choice. Never touches a member's entry. */
export function discardGuest(): void {
  stopGuestMode();
  try { localStorage.removeItem(GUEST_CHOSEN_KEY); } catch { /* ignore */ }
}

/**
 * Write the quick entry. It decides who a page load opens as, so when this
 * site's localStorage is full, the spare copy of the chain snapshot makes way
 * for it. The chain itself is in the database, and the newest snapshot stays.
 */
function writeSessionEntry(user: UserMeta): void {
  const key = networkScoped("me");
  const entry = JSON.stringify(user);
  try {
    localStorage.setItem(key, entry);
    return;
  } catch { /* full: make room below */ }
  try {
    if (localStorage.getItem(networkScoped("__swarm_chain_snapshot"))) {
      localStorage.removeItem(networkScoped("__swarm_chain_snapshot_prev"));
    }
    localStorage.setItem(key, entry);
  } catch (error) {
    logAuthError("Failed to write session entry", error);
  }
}

/** Put a live member's quick entry back after a guest was written over it. */
export function reclaimSessionEntry(member: UserMeta): void {
  discardGuest();
  writeSessionEntry(member);
}

/**
 * Single writer for "this account is now the active session".
 * Writes every session flag together and announces the login.
 */
async function activateSession(user: UserMeta, options: { announce?: boolean } = {}): Promise<void> {
  const { announce = true } = options;

  if (!isGuestUser(user)) discardGuest();

  clearSignOutMarker();
  // Before anybody is signed in: from here on the key is only given out through the gate.
  if (isEntityOrigin(user.entity)) markEntity(user.id, user.entity);
  writeSessionEntry(user);
  await setLastActiveUserId(user.id);
  if (announce) window.dispatchEvent(new Event("user-login"));
}

/**
 * Refresh the stored session entry after a profile edit. Keeps the fast
 * entry and the durable marker in step — callers must not write `me` directly.
 */
export async function updateActiveSessionUser(
  user: { id: string } & Partial<UserMeta>
): Promise<void> {
  const current = getCurrentUser();
  if (!current || current.id !== user.id) return;
  await activateSession({ ...current, ...user } as UserMeta, { announce: false });
}

export type SessionRestoreResult =

  | { status: "restored"; user: UserMeta }
  | { status: "none" }
  /** Accounts exist, but only the person can say which one is theirs. */
  | { status: "choose"; accounts: AccountChoice[] }
  | { status: "unavailable"; reason: string };

function currentMember(): UserMeta | null {
  const current = getCurrentUser();
  return current && !isGuestUser(current) ? current : null;
}

/** Accounts on this chain that a merge has not retired. Throws when storage can't be read. */
export async function listRealAccounts(): Promise<UserMeta[]> {
  let accounts: UserMeta[];
  try {
    accounts = (await getAll<UserMeta>("users")).filter(isLocalAccountMeta);
  } catch (error) {
    // No IndexedDB at all: there is no account here to lose.
    if (typeof indexedDB === "undefined") return [];
    throw error;
  }
  const retired = await Promise.all(accounts.map((a) =>
    get<{ k: string; v: unknown }>("meta", RETIRED_META_PREFIX + a.id)));
  return accounts.filter((_, i) => !retired[i]?.v);
}

/**
 * Attempt to resolve the session, distinguishing "no account on this device"
 * from "local storage could not be read right now" (blocked DB upgrade, Brave
 * shields, private mode). Callers must NOT treat `unavailable` as signed out,
 * and must let the person pick on `choose`. A guest entry is never an answer
 * while this chain has a member's account: it is discarded.
 */
export async function restoreSessionAttempt(): Promise<SessionRestoreResult> {
  const current = currentMember();
  if (current) return { status: "restored", user: current };

  // Nobody to restore, and no guest that might be standing in for somebody.
  if (hasIntentionalSignOut() && !getCurrentUser()) return { status: "none" };

  // The usual case, answered by two small reads instead of the whole table.
  if (!hasIntentionalSignOut()) {
    const lastId = await getLastActiveUserId();
    const last = lastId ? await get<UserMeta>("users", lastId).catch(() => undefined) : undefined;
    if (isLocalAccountMeta(last)) {
      const since = currentMember();
      if (since) return { status: "restored", user: since };
      if (hasIntentionalSignOut()) return { status: "none" };
      await activateSession(last);
      return { status: "restored", user: last };
    }
  }

  let accounts: UserMeta[];
  let real: UserMeta[];
  try {
    // Deliberately unguarded: a throw here means storage is unreadable.
    const stored = await getAll<UserMeta>("users");
    accounts = stored.filter(isLocalAccountMeta);
    real = await listRealAccounts();
  } catch (error) {
    if (typeof indexedDB === "undefined") return { status: "none" };
    logAuthError("Session restore could not read local accounts", error);
    return { status: "unavailable", reason: (error as Error)?.name ?? "storage-error" };
  }

  let chosen: UserMeta | undefined;
  let choices: AccountChoice[] = [];
  if (accounts.length > 0) {
    const lastId = await getLastActiveUserId();
    chosen = accounts.find((a) => a.id === lastId) ?? (accounts.length === 1 ? accounts[0] : undefined);
    if (!chosen) {
      // Marker lost and several identities exist. We can't guess which one,
      // but an account that a merge retired is never the answer.
      if (real.length === 1) chosen = real[0];
      else choices = real.map((user) => ({ user, original: false }));
    }
  } else if (!hasChosenGuest() && !signedOutOfOriginal()) {
    choices = (await listOriginalAccounts()).map((user) => ({ user, original: true }));
  }

  // Somebody may have signed in or out while storage was being read.
  const since = currentMember();
  if (since) return { status: "restored", user: since };
  if (real.length > 0) discardGuest();
  if (hasIntentionalSignOut()) return { status: "none" };
  if (choices.length > 0) return { status: "choose", accounts: choices };
  if (!chosen) return { status: "none" };

  await activateSession(chosen);
  return { status: "restored", user: chosen };
}

/**
 * Put back whatever the durable half of a live session has lost, so that the
 * account is still found when the quick entry goes missing.
 */
export async function reinforceSession(): Promise<void> {
  const user = currentMember();
  if (!user || !isLocalAccountMeta(user)) return;
  try {
    const [stored, key, lastId] = await Promise.all([
      get<UserMeta>("users", user.id),
      get<{ k: string; v: WrappedKey }>("meta", user.wrappedKeyRef),
      getLastActiveUserId(),
    ]);
    if (currentMember()?.id !== user.id || !key?.v) return;
    if (!isLocalAccountMeta(stored)) await put("users", { ...(stored ?? {}), ...user });
    if (lastId !== user.id && currentMember()?.id === user.id) await setLastActiveUserId(user.id);
  } catch (error) {
    console.warn("[auth] Could not check the stored session", error);
  }
}


/** On SwarmOS, offers to open the computer with this account too (`app/swarmosLink.ts`). Never blocks, never fails. */
function tellSwarmos(user: UserMeta, password: string): void {
  void import("./app/swarmosLink").then((m) => m.tellSwarmos(user.username, password)).catch(() => {});
}

// Create new local account
export async function createLocalAccount(
  username: string,
  displayName: string,
  passphrase: Passphrase,
  options: { networkMode?: NetworkMode; /** For an entity: where it came from. */ entity?: EntityOrigin } = {}
): Promise<UserMeta> {
  const normalizedPassphrase = typeof passphrase === "string" ? passphrase.trim() : passphrase;
  if (!normalizedPassphrase) {
    throw new Error("Passphrase is required to secure the identity key");
  }

  const networkMode = options.networkMode === "builder" ? "builder" : "swarm";

  const keys = await genIdentityKeyPair();
  const wrapped = await wrapPrivateKey(keys.privateKey, normalizedPassphrase);
  
  const userId = await computeUserId(keys.publicKey);
  const wrappedKeyRef = `meta:wrappedKey:${userId}`;
  
  const userMeta: UserMeta = {
    id: userId,
    username,
    displayName,
    publicKey: keys.publicKey,
    wrappedKeyRef,
    createdAt: new Date().toISOString(),
    ...(options.entity ? { entity: options.entity } : {}),
  };
  
  // Store wrapped key in IndexedDB
  await put("meta", { k: wrappedKeyRef, v: wrapped });
  
  // Store user in users store for profile lookup
  await put("users", userMeta);

  // Write every session flag together (fast entry + durable marker) and
  // clear any prior intentional sign-out.
  await activateSession(userMeta, { announce: false });

  
  // Award genesis credits. Citizenship pays nothing, so an entity gets none.
  if (!options.entity) await awardGenesisCredits(userId);

  // Signup's "Offline Mode" is carried via networkMode === 'builder' for
  // backward compatibility with the wizard, but the persisted mode stays
  // 'swarm' — Builder is the User-Cell engine, not a boot mode.
  const startOffline = networkMode === "builder";
  updateConnectionState({
    enabled: !startOffline,
    mode: "swarm",
    lastConnectedAt: startOffline ? null : Date.now(),
  });
  setFeatureFlag("swarmMeshMode", true);
  
  await cacheUnlockedPrivateKey(keys.privateKey, userId);

  // SwarmOS made this account itself where it is the one who knows the password.
  if (typeof normalizedPassphrase === "string") tellSwarmos(userMeta, normalizedPassphrase);

  // Announce only once the signing key and public deposit address are ready.
  window.dispatchEvent(new Event("user-login"));

  return userMeta;
}

// Get current logged in user from localStorage (fast, synchronous)
export function getCurrentUser(): UserMeta | null {
  const stored = localStorage.getItem(networkScoped("me"));
  if (!stored) return null;
  try {
    return JSON.parse(stored);
  } catch {
    return null;
  }
}

/**
 * Back-compat wrapper over `restoreSessionAttempt`. Prefer the session store
 * (`src/lib/session/sessionStore.ts`) — this collapses "storage unavailable"
 * into `null`, which callers must not read as "signed out".
 */
export async function attemptSessionRestore(): Promise<UserMeta | null> {
  const result = await restoreSessionAttempt();
  return result.status === "restored" ? result.user : null;
}


// Login (unwrap keys). `offerLink: false` where the account or its password is about to go: SwarmOS then offers no link to it.
export async function loginUser(passphrase?: string, { offerLink = true }: { offerLink?: boolean } = {}): Promise<string | null> {
  const user = getCurrentUser();
  if (!user) return null;

  const wrappedData = await get<{ k: string; v: WrappedKey }>("meta", user.wrappedKeyRef);
  if (!wrappedData) return null;

  const wrapped = wrappedData.v;

  if (wrapped.rawStored) {
    await cacheUnlockedPrivateKey(wrapped.wrapped, user.id);
    return wrapped.wrapped;
  }

  if (!passphrase) {
    throw new Error("Passphrase required");
  }

  const { wrapped: sealed, salt, iv } = wrapped;
  if (!salt || !iv) throw new Error("This device's account key is incomplete");
  const privateKey = await unwrapPrivateKey({ wrapped: sealed, salt, iv }, passphrase);
  await cacheUnlockedPrivateKey(privateKey, user.id);
  if (offerLink && !isGuestUser(user)) tellSwarmos(user, passphrase);
  // Accounts from before sovereign recovery get their genesis vault the first
  // time the password is entered, as signup would have done. Never blocks.
  if (!isGuestUser(user)) {
    void import("./backup/vaultCustody")
      .then((m) => m.ensureGenesisVault(privateKey, user, passphrase))
      .catch((error) => console.warn("[auth] Genesis recovery vault deferred", error));
  }
  return privateKey;
}

/** Whether this password is the one of that account on this device. Throws when that can't be found out now. */
export async function opensAccount(user: UserMeta, passphrase: Passphrase): Promise<boolean> {
  const stored = (await get<{ k: string; v: WrappedKey }>("meta", user.wrappedKeyRef))?.v;
  if (!stored || stored.rawStored || !stored.salt || !stored.iv) return false;
  try {
    await unwrapPrivateKey({ wrapped: stored.wrapped, salt: stored.salt, iv: stored.iv }, passphrase);
    return true;
  } catch (error) {
    // What decrypting with the wrong key ends in.
    if ((error as Error | null)?.name === "OperationError") return false;
    throw error;
  }
}

// Logout
export function logoutUser() {
  // Record that this sign-out was intentional so boot never silently
  // restores the session. Cleared by every sign-in path.
  setSignOutMarker();
  try { localStorage.removeItem(networkScoped("me")); } catch { /* ignore */ }
  // Storage may have been too full for the marker until the entry went.
  if (!hasIntentionalSignOut()) setSignOutMarker();
  clearUnlockedPrivateKeyCache();
  // Don't clear lastActiveUserId — we want to remember for next restore
  window.dispatchEvent(new Event("user-logout"));
}


// List locally stored accounts (from IndexedDB)
export async function getStoredAccounts(): Promise<UserMeta[]> {
  try {
    const stored = await getAll<UserMeta>("users");
    return stored.filter(isLocalAccountMeta);
  } catch (error) {
    logAuthError("Failed to load stored accounts", error);
    return [];
  }
}

// Restore a local account into active session
export async function restoreLocalAccount(userId: string): Promise<UserMeta | null> {
  try {
    const storedAccounts = await getStoredAccounts();
    const match = storedAccounts.find((account) => account.id === userId);
    if (!match) return null;

    if (!match.wrappedKeyRef) {
      logAuthError(
        "Attempted to restore account without wrapped key metadata",
        new Error(`Missing wrappedKeyRef for ${userId}`)
      );
      return null;
    }

    await activateSession(match);
    return match;

  } catch (error) {
    logAuthError("Failed to restore local account", error);
    return null;
  }
}

// Export backup
export async function exportAccountBackup(): Promise<string> {
  const user = getCurrentUser();
  if (!user) throw new Error("No user logged in");
  
  const wrappedData = await get<{ k: string; v: WrappedKey }>("meta", user.wrappedKeyRef);
  if (!wrappedData) throw new Error("Key data not found");
  
  const backup = {
    version: 1,
    user: { ...user, entity: entityOrigin(user.id) },
    wrappedKey: wrappedData.v,
    exportedAt: new Date().toISOString(),
  };
  
  return JSON.stringify(backup);
}

// Import backup
export async function importAccountBackup(backupJson: string): Promise<UserMeta> {
  const backup = JSON.parse(backupJson);
  
  if (backup.version !== 1) {
    throw new Error("Unsupported backup version");
  }
  
  const userMeta: UserMeta = backup.user;
  
  // Store wrapped key
  await put("meta", { k: userMeta.wrappedKeyRef, v: backup.wrappedKey });
  
  // Store user meta
  await put("users", userMeta);
  await activateSession(userMeta);

  
  return userMeta;
}

/**
 * Rehydrate an identity opened from the sovereign recovery vault.
 * The raw key is re-wrapped under a NEW local password for this device;
 * the outer-shell passphrase is never stored.
 */
export async function restoreAccountFromVault(
  vaultPayload: { userId: string; privateKey: string; user: Omit<UserMeta, "wrappedKeyRef"> & { wrappedKeyRef?: string } },
  newLocalPassword: string,
): Promise<UserMeta> {
  const password = newLocalPassword.trim();
  if (password.length < 8) throw new Error("Choose a local password of at least 8 characters.");
  const userId = await computeUserId(vaultPayload.user.publicKey);
  if (userId !== vaultPayload.userId || userId !== vaultPayload.user.id) {
    throw new Error("The recovered identity does not match its public key.");
  }

  const wrappedKeyRef = `meta:wrappedKey:${userId}`;
  const existing = await get<UserMeta>("users", userId).catch(() => undefined);
  const userMeta: UserMeta = {
    ...(existing ?? {}),
    id: userId,
    username: vaultPayload.user.username,
    displayName: vaultPayload.user.displayName ?? existing?.displayName,
    publicKey: vaultPayload.user.publicKey,
    wrappedKeyRef,
    createdAt: vaultPayload.user.createdAt,
    ...(vaultPayload.user.profile || existing?.profile ? { profile: { ...(existing?.profile ?? {}), ...(vaultPayload.user.profile ?? {}) } } : {}),
    ...(vaultPayload.user.entity ? { entity: vaultPayload.user.entity } : {}),
  };

  await put("meta", { k: wrappedKeyRef, v: await wrapPrivateKey(vaultPayload.privateKey, password) });
  await put("users", userMeta);
  await activateSession(userMeta, { announce: false });
  await cacheUnlockedPrivateKey(vaultPayload.privateKey, userId);
  tellSwarmos(userMeta, password);
  window.dispatchEvent(new Event("user-login"));
  return userMeta;
}
