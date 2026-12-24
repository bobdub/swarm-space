type Built = { actorId: string };

let heir: ((record: Built) => string) | null = null;

/** Who a building passed to with the land under it (`realEstateMarket.ts`). */
export function setBuildHeir(fn: ((record: Built) => string) | null): void {
  heir = fn;
}

/** Whose a placement is: its maker's, or whoever has since bought the land it stands on. */
export function buildOwnerId(record: Built): string {
  return heir ? heir(record) : record.actorId;
}

/** Ownership is identity-based, never based on who cached the record. */
export function ownsPlacement(record: Built, actorId?: string | null): boolean {
  return Boolean(actorId && buildOwnerId(record) === actorId);
}

export function ownsPendingBuild(
  record: { ownerId?: string; universeKey?: string },
  actorId?: string,
  universeKey = 'global',
): boolean {
  // Unattributed historical drafts are retained but cannot be adopted by another account.
  return Boolean(actorId && record.ownerId === actorId && record.universeKey === universeKey);
}