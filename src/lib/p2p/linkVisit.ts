/**
 * When the link in the address bar was opened.
 *
 * An invite, meeting or shared-post link asks for a connection each time the
 * app looks at the address. Opening one is the person's wish to connect; a
 * reload of the same page is not, so it must not undo a Disconnect.
 */

function pageOpenedAt(): number {
  try {
    const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    return !entry || entry.type === 'navigate' ? performance.timeOrigin : 0;
  } catch {
    return 0;
  }
}

let openedAt = pageOpenedAt();

/** The person followed a link inside the app. */
export function noteLinkOpened(at = Date.now()): void {
  openedAt = at;
}

let address: string | null = null;

/**
 * Where the app is now. The first address is the page's own, maybe a reload;
 * every later one was opened by the person inside the app. Call it before
 * dialing for a link: whoever sees a new address first records the visit.
 */
export function noteAddress(next: string): void {
  if (address !== null && address !== next) noteLinkOpened();
  address = next;
}

export function linkOpenedAfter(at: number): boolean {
  return openedAt > at;
}
