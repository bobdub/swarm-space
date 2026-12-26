/**
 * A merge changes who a device speaks for. The call manager keeps the account
 * it was created with for the life of the page, so a page that carries on
 * after a merge announces the old identity in rooms and leaves its audio
 * playing on both devices. Only a page load gives it one clean identity.
 */

/** Time for the leave notice to go out before the page goes away. */
const LEAVE_FLUSH_MS = 300;
/** Long enough on the master to read the result and hand over its vault. */
export const MASTER_REFRESH_DELAY_MS = 5_000;

export type MergeSide = "master" | "retiring";

const page = {
  reload: () => window.location.reload(),
  replace: (url: string) => window.location.replace(url),
};

let refreshing = false;

/** Leave the current call for good: peers are told, and the microphone and camera close. */
export async function leaveLiveCall(): Promise<void> {
  try {
    const { getExistingWebRTCManager } = await import("@/lib/webrtc/manager");
    const manager = getExistingWebRTCManager();
    if (!manager) return;
    manager.stopLocalStream();
    await manager.leaveRoom();
  } catch (err) {
    console.warn("[merge] could not leave the live call", err);
  }
}

/** Leave any call, then load the page again (at `url` when given). Runs once per page. */
export async function refreshIdentity(url?: string, nav: typeof page = page): Promise<void> {
  if (refreshing) return;
  refreshing = true;
  await leaveLiveCall();
  await new Promise((resolve) => setTimeout(resolve, LEAVE_FLUSH_MS));
  if (url) nav.replace(url);
  else nav.reload();
}

/**
 * Both devices leave their calls the moment a merge finishes. The master then
 * refreshes by itself. The retired device waits for its owner's choice in the
 * merge panel, which refreshes it whichever way the panel is left.
 */
export function onMergeFinished(side: MergeSide): void {
  void leaveLiveCall();
  if (side === "master") setTimeout(() => void refreshIdentity(), MASTER_REFRESH_DELAY_MS);
}
