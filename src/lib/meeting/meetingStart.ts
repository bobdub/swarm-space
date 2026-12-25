/**
 * The room this tab's user just started from the lobby. They go straight in;
 * anyone who opens the link, the host after a reload included, gets the join
 * screen first. Kept in memory so a reload forgets it.
 */
let startedRoomId: string | null = null;

export function markMeetingStarted(roomId: string): void { startedRoomId = roomId; }

export function wasMeetingJustStarted(roomId: string): boolean { return startedRoomId === roomId; }

export function clearMeetingStarted(): void { startedRoomId = null; }
