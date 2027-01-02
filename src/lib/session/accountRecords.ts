/**
 * Accounts as they lie in this browser's storage, and the way over from the
 * original chain's storage to this one.
 *
 * Every chain keeps its own database, so a preview or test deployment starts
 * with an empty one. An account made at the same address before chains were
 * separated is still in the original database. It is only ever read there:
 * bringing it over copies the account and its encrypted key, nothing else, and
 * never replaces anything this chain already holds.
 */
import { IS_SWARM } from "@/lib/blockchain/network";
import { get, put } from "@/lib/store";
import type { UserMeta } from "@/lib/auth";

const ORIGINAL_DB = "imagination-db";
const ORIGINAL_SIGNED_OUT_KEY = "session-signed-out";
const OPEN_TIMEOUT_MS = 4000;

export const LAST_ACTIVE_META_KEY = "meta:lastActiveUserId";
export const RETIRED_META_PREFIX = "account-merge:retired:";
/** The key wrapped under a wallet-only passphrase, where the member set one. */
export const WALLET_LOCK_WRAP_PREFIX = "wallet-lock-wrap:";

type MetaRow = { k: string; v: unknown };

/** An account somebody can continue with; `original` when it is still in the original chain's storage. */
export interface AccountChoice {
  user: UserMeta;
  original: boolean;
}

export function isLocalAccountMeta(entry: unknown): entry is UserMeta {
  if (!entry || typeof entry !== "object") return false;
  const candidate = entry as Partial<UserMeta> & { _guest?: boolean };
  return (
    !candidate._guest &&
    typeof candidate.id === "string" &&
    typeof candidate.username === "string" &&
    typeof candidate.publicKey === "string" &&
    typeof candidate.wrappedKeyRef === "string" &&
    candidate.wrappedKeyRef.length > 0 &&
    typeof candidate.createdAt === "string"
  );
}

/** Open the original database as it is. Never creates or upgrades it. */
function openOriginal(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) { db?.close(); return; }
      settled = true;
      clearTimeout(timer);
      resolve(db);
    };
    const timer = setTimeout(() => finish(null), OPEN_TIMEOUT_MS);
    try {
      const request = indexedDB.open(ORIGINAL_DB);
      // Only fired when there is no such database: undo its creation.
      request.onupgradeneeded = () => request.transaction?.abort();
      request.onerror = (event) => { event.preventDefault(); finish(null); };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        finish(request.result);
      };
    } catch {
      finish(null);
    }
  });
}

async function readOriginal<T>(read: (users: IDBObjectStore, meta: IDBObjectStore) => Promise<T>): Promise<T | null> {
  if (IS_SWARM || typeof indexedDB === "undefined") return null;
  const db = await openOriginal();
  if (!db) return null;
  try {
    if (!db.objectStoreNames.contains("users") || !db.objectStoreNames.contains("meta")) return null;
    const tx = db.transaction(["users", "meta"], "readonly");
    return await read(tx.objectStore("users"), tx.objectStore("meta"));
  } catch (error) {
    console.warn("[session] Could not read the original accounts", error);
    return null;
  } finally {
    db.close();
  }
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Usable accounts in the original chain's storage, the last active one first. Always empty on SWARM itself. */
export async function listOriginalAccounts(): Promise<UserMeta[]> {
  return (await readOriginal(async (users, meta) => {
    const [rows, last] = await Promise.all([
      result<unknown[]>(users.getAll()),
      result<MetaRow | undefined>(meta.get(LAST_ACTIVE_META_KEY)),
    ]);
    const usable = await Promise.all(rows.filter(isLocalAccountMeta).map(async (user) => {
      const [key, retired] = await Promise.all([
        result<MetaRow | undefined>(meta.get(user.wrappedKeyRef)),
        result<MetaRow | undefined>(meta.get(RETIRED_META_PREFIX + user.id)),
      ]);
      return key?.v && !retired?.v ? [user] : [];
    }));
    return usable.flat().sort((a, b) => Number(b.id === last?.v) - Number(a.id === last?.v));
  })) ?? [];
}

/** True when the member signed out on purpose in the original chain's storage. */
export function signedOutOfOriginal(): boolean {
  try {
    return localStorage.getItem(ORIGINAL_SIGNED_OUT_KEY) != null;
  } catch {
    return false;
  }
}

/**
 * Copy one account and its encrypted key from the original storage into this
 * chain's. The unlocked key is never copied, so the wallet asks for the
 * password once. Returns false when the account is not there.
 */
export async function copyOriginalAccount(userId: string): Promise<boolean> {
  const found = await readOriginal(async (users, meta) => {
    const user = await result<unknown>(users.get(userId));
    if (!isLocalAccountMeta(user)) return null;
    const [key, walletLock] = await Promise.all([
      result<MetaRow | undefined>(meta.get(user.wrappedKeyRef)),
      result<MetaRow | undefined>(meta.get(WALLET_LOCK_WRAP_PREFIX + userId)),
    ]);
    return key?.v ? { user, rows: walletLock?.v ? [key, walletLock] : [key] } : null;
  });
  if (!found) return false;

  const here = await get<unknown>("users", userId);
  if (isLocalAccountMeta(here) && (await get<MetaRow>("meta", here.wrappedKeyRef))?.v) return true;
  for (const row of found.rows) {
    if (!(await get<MetaRow>("meta", row.k))?.v) await put("meta", row);
  }
  // The account goes in last: once it is listed, its key is already there.
  const { id, username, displayName, publicKey, wrappedKeyRef, createdAt, profile, entity } = found.user;
  await put("users", { id, username, displayName, publicKey, wrappedKeyRef, createdAt, profile, ...(entity ? { entity } : {}) });
  return true;
}
