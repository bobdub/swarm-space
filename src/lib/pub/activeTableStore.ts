/**
 * activeTableStore — how to leave the pub table the local player is at.
 *
 * PubGameLayer owns the open table and says here how to leave it; "hold to
 * leave" (`PubLeaveHold`) calls that.
 */

let leaveFn: (() => void) | null = null;

export function setActiveTable(tableId: string | null, leave: (() => void) | null): void {
  leaveFn = tableId ? leave : null;
}

export function leaveActiveTable(): void {
  leaveFn?.();
}
