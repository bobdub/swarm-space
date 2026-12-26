/**
 * Local half of "Delete Account": drop every IndexedDB database this origin
 * owns and report what actually happened, so Settings never says the account
 * is gone when the browser refused or could not confirm the deletion.
 *
 * `indexedDB.deleteDatabase` fires `blocked` while another tab (or a
 * connection in this tab) still has the database open; the request then
 * stays pending until those connections close. We wait a short grace period
 * for that, then report the database as blocked instead of pretending it was
 * deleted. After the attempts we list the databases again to verify.
 *
 * This only covers this device. Copies held by peers are outside our control
 * and are never reported as deleted here.
 */

export type DbDeleteOutcome = 'deleted' | 'blocked' | 'failed' | 'timed-out';

export interface DbDeleteResult {
  name: string;
  outcome: DbDeleteOutcome;
}

export interface LocalWipeReport {
  /** The browser could list its databases (`indexedDB.databases()`). */
  enumerated: boolean;
  databases: DbDeleteResult[];
  /** Databases still listed after the attempts (only known when enumerated). */
  remaining: string[];
  /** Every listed database was deleted and none is listed any more. */
  verified: boolean;
}

export interface LocalWipeOptions {
  /** How long to keep waiting after `blocked` before giving up on that database. */
  blockedGraceMs?: number;
  /** How long to wait for a request that fires no event at all. */
  timeoutMs?: number;
}

type EnumerableFactory = IDBFactory & { databases?: () => Promise<{ name?: string }[]> };

const DEFAULT_BLOCKED_GRACE_MS = 3000;
const DEFAULT_TIMEOUT_MS = 10000;

function deleteOne(
  factory: IDBFactory,
  name: string,
  blockedGraceMs: number,
  timeoutMs: number,
): Promise<DbDeleteOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = (outcome: DbDeleteOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(overallTimer);
      if (graceTimer) clearTimeout(graceTimer);
      resolve(outcome);
    };
    const overallTimer = setTimeout(() => finish('timed-out'), timeoutMs);
    let req: IDBOpenDBRequest;
    try {
      req = factory.deleteDatabase(name);
    } catch {
      finish('failed');
      return;
    }
    req.onsuccess = () => finish('deleted');
    req.onerror = () => finish('failed');
    req.onblocked = () => {
      // Other connections were asked to close; give them a moment.
      if (!graceTimer) graceTimer = setTimeout(() => finish('blocked'), blockedGraceMs);
    };
  });
}

async function listDatabaseNames(factory: EnumerableFactory): Promise<string[] | null> {
  if (typeof factory.databases !== 'function') return null;
  try {
    const dbs = await factory.databases();
    return dbs.map((d) => d.name).filter((n): n is string => typeof n === 'string' && n.length > 0);
  } catch {
    return null;
  }
}

/**
 * Empties localStorage and sessionStorage. Swarm Browser keeps the copy from before it
 * moved to its own address; it sees the note left here and deletes that copy too
 * (docs/features/swarm-browser.md).
 */
export function wipeLocalSettings(): void {
  try {
    const moved = localStorage.getItem('swarm-browser:moved') ?? localStorage.getItem('swarm-browser:wiped');
    localStorage.clear();
    if (moved) localStorage.setItem('swarm-browser:wiped', moved);
  } catch { /* ignore */ }
  try { sessionStorage.clear(); } catch { /* ignore */ }
}

export async function wipeLocalDatabases(
  factory: IDBFactory | undefined = typeof indexedDB !== 'undefined' ? indexedDB : undefined,
  options: LocalWipeOptions = {},
): Promise<LocalWipeReport> {
  const blockedGraceMs = options.blockedGraceMs ?? DEFAULT_BLOCKED_GRACE_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!factory) return { enumerated: false, databases: [], remaining: [], verified: false };

  const names = await listDatabaseNames(factory as EnumerableFactory);
  if (names === null) return { enumerated: false, databases: [], remaining: [], verified: false };

  const databases = await Promise.all(
    names.map(async (name) => ({ name, outcome: await deleteOne(factory, name, blockedGraceMs, timeoutMs) })),
  );

  const after = await listDatabaseNames(factory as EnumerableFactory);
  const remaining = after === null ? names : after.filter((n) => names.includes(n));
  const verified =
    after !== null && remaining.length === 0 && databases.every((d) => d.outcome === 'deleted');

  return { enumerated: true, databases, remaining, verified };
}

export interface LocalWipeSummary {
  ok: boolean;
  message: string;
  /** Retrying can help (a blocked or failed delete), as opposed to an unsupported browser. */
  canRetry: boolean;
}

export function describeLocalWipe(report: LocalWipeReport): LocalWipeSummary {
  if (report.verified) {
    return { ok: true, message: 'Your account data was removed from this device.', canRetry: false };
  }
  if (!report.enumerated) {
    return {
      ok: false,
      message:
        "This browser can't list its local databases, so we couldn't confirm your data was removed from this device. Clear this site's data in your browser settings to be sure.",
      canRetry: false,
    };
  }
  const stuck = report.databases.filter((d) => d.outcome !== 'deleted').map((d) => d.name);
  const leftover = Array.from(new Set([...stuck, ...report.remaining]));
  const blocked = report.databases.some((d) => d.outcome === 'blocked' || d.outcome === 'timed-out');
  const count = leftover.length === 1 ? '1 local database was' : `${leftover.length} local databases were`;
  const reason = blocked
    ? ' Another Swarm Space tab or window is probably still using it. Close other Swarm Space tabs, then retry.'
    : ' Retry, or clear this site\'s data in your browser settings.';
  return { ok: false, message: `${count} not removed from this device.${reason}`, canRetry: true };
}

/**
 * A blocked delete can be held by this very tab (a store that never closes
 * its connection). Retry therefore reloads first: the marker below survives
 * the reload, and `main.tsx` finishes the wipe before the app mounts or opens
 * any database (`finishPendingAccountWipe`).
 */
export const PENDING_WIPE_KEY = 'swarm-pending-account-wipe';

export function markPendingAccountWipe(): boolean {
  try {
    localStorage.setItem(PENDING_WIPE_KEY, '1');
    return localStorage.getItem(PENDING_WIPE_KEY) === '1';
  } catch {
    return false;
  }
}

export function hasPendingAccountWipe(): boolean {
  try { return localStorage.getItem(PENDING_WIPE_KEY) === '1'; } catch { return false; }
}

export function clearPendingAccountWipe(): void {
  try { localStorage.removeItem(PENDING_WIPE_KEY); } catch { /* ignore */ }
}
