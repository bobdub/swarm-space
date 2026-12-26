/**
 * Device-local notes that let private-project membership changes survive a
 * peer being offline when they happen.
 *
 * - `revoked`: on the owner's device, guests removed from a private project.
 *   Each time one of them reconnects (and proves who they are) the owner
 *   sends them the current copy, which no longer lists them, so their device
 *   drops the project.
 * - `left`: on a guest's device, private projects the guest left. The copy
 *   without them goes to the owner whenever the owner reconnects, and an
 *   owner copy older than the leave can't quietly re-add the guest. Ones the
 *   owner took the guest out of are noted here too, so another of the guest's
 *   own devices can't bring back its older copy.
 * - `joined`: on a guest's device, the owner's date on the invitation last
 *   taken up, so own devices can tell a later invitation from an old copy.
 * - `deleted`: private projects this member deleted, told to their own other
 *   devices so one that was away can't bring the project back.
 *
 * Entries are kept for 30 days, deletions for a year. Stored per local user
 * in localStorage.
 */

const KEY_PREFIX = 'swarm-private-projects:v1:';
export const PRIVATE_PROJECT_NOTE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DELETED_TTL_MS = 365 * 24 * 60 * 60 * 1000;

interface LedgerShape {
  revoked: Record<string, Record<string, number>>;
  left: Record<string, number>;
  joined: Record<string, number>;
  deleted: Record<string, number>;
}

function read(selfId: string): LedgerShape {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + selfId);
    if (!raw) return { revoked: {}, left: {}, joined: {}, deleted: {} };
    const parsed = JSON.parse(raw) as Partial<LedgerShape>;
    return {
      revoked: parsed.revoked && typeof parsed.revoked === 'object' ? parsed.revoked : {},
      left: parsed.left && typeof parsed.left === 'object' ? parsed.left : {},
      joined: parsed.joined && typeof parsed.joined === 'object' ? parsed.joined : {},
      deleted: parsed.deleted && typeof parsed.deleted === 'object' ? parsed.deleted : {},
    };
  } catch {
    return { revoked: {}, left: {}, joined: {}, deleted: {} };
  }
}

function write(selfId: string, ledger: LedgerShape, now: number): void {
  const cutoff = now - PRIVATE_PROJECT_NOTE_TTL_MS;
  for (const [projectId, users] of Object.entries(ledger.revoked)) {
    for (const [userId, at] of Object.entries(users)) {
      if (!(at > cutoff)) delete users[userId];
    }
    if (Object.keys(users).length === 0) delete ledger.revoked[projectId];
  }
  for (const dates of [ledger.left, ledger.joined]) {
    for (const [projectId, at] of Object.entries(dates)) if (!(at > cutoff)) delete dates[projectId];
  }
  for (const [projectId, at] of Object.entries(ledger.deleted)) {
    if (!(at > now - DELETED_TTL_MS)) delete ledger.deleted[projectId];
  }
  try {
    localStorage.setItem(KEY_PREFIX + selfId, JSON.stringify(ledger));
  } catch { /* storage full or unavailable: best effort */ }
}

export function noteGuestRevoked(selfId: string, projectId: string, guestId: string, at = Date.now()): void {
  const ledger = read(selfId);
  const guests = (ledger.revoked[projectId] ??= {});
  guests[guestId] = Math.max(at, guests[guestId] ?? 0);
  write(selfId, ledger, Date.now());
}

export function clearGuestRevoked(selfId: string, projectId: string, guestId: string, now = Date.now()): void {
  const ledger = read(selfId);
  if (ledger.revoked[projectId]) delete ledger.revoked[projectId][guestId];
  write(selfId, ledger, now);
}

/** Private projects this device removed `guestId` from (still within the TTL). */
export function projectsRevokedFor(selfId: string, guestId: string, now = Date.now()): string[] {
  const cutoff = now - PRIVATE_PROJECT_NOTE_TTL_MS;
  const ledger = read(selfId);
  return Object.entries(ledger.revoked)
    .filter(([, users]) => (users[guestId] ?? 0) > cutoff)
    .map(([projectId]) => projectId);
}

/** When each guest was removed from `projectId`, for the owner's other devices. */
export function revokedFrom(selfId: string, projectId: string): Record<string, number> {
  return read(selfId).revoked[projectId] ?? {};
}

export function noteProjectLeft(selfId: string, projectId: string, at = Date.now()): void {
  const ledger = read(selfId);
  ledger.left[projectId] = at;
  write(selfId, ledger, Date.now());
}

export function clearProjectLeft(selfId: string, projectId: string, now = Date.now()): void {
  const ledger = read(selfId);
  delete ledger.left[projectId];
  write(selfId, ledger, now);
}

/** When this device left `projectId`, or null. */
export function projectLeftAt(selfId: string, projectId: string, now = Date.now()): number | null {
  const at = read(selfId).left[projectId];
  return typeof at === 'number' && at > now - PRIVATE_PROJECT_NOTE_TTL_MS ? at : null;
}

export function noteProjectJoined(selfId: string, projectId: string, at: number, now = Date.now()): void {
  const ledger = read(selfId);
  if (!(at > (ledger.joined[projectId] ?? 0))) return;
  ledger.joined[projectId] = at;
  write(selfId, ledger, now);
}

/** The owner's date on the invitation to `projectId` last taken up, or null. */
export function projectJoinedAt(selfId: string, projectId: string): number | null {
  return read(selfId).joined[projectId] ?? null;
}

export function projectsLeft(selfId: string, now = Date.now()): string[] {
  const cutoff = now - PRIVATE_PROJECT_NOTE_TTL_MS;
  return Object.entries(read(selfId).left).filter(([, at]) => at > cutoff).map(([id]) => id);
}

export function noteProjectDeleted(selfId: string, projectId: string, now = Date.now()): void {
  const ledger = read(selfId);
  ledger.deleted[projectId] = now;
  write(selfId, ledger, now);
}

/** Private projects this member deleted. */
export function projectsDeleted(selfId: string, now = Date.now()): string[] {
  return Object.entries(read(selfId).deleted).filter(([, at]) => at > now - DELETED_TTL_MS).map(([id]) => id);
}
