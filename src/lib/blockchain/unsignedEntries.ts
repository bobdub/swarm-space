/**
 * Entries written on this device while the wallet was locked, waiting for the
 * member's signature. Only `recordEntry` adds to the list, never anything a
 * peer sent: signing is always for something this member did here.
 */
import { networkScoped } from "@/lib/blockchain/network";

const KEY = networkScoped("swarm-own-unsigned-entries");
const MAX = 1_000;

export function unsignedEntryIds(): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function save(ids: string[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(ids.slice(-MAX))); } catch { /* storage unavailable */ }
}

export function rememberUnsigned(id: string): void {
  save([...unsignedEntryIds(), id]);
}

export function forgetUnsigned(ids: ReadonlySet<string>): void {
  if (ids.size > 0) save(unsignedEntryIds().filter((id) => !ids.has(id)));
}
