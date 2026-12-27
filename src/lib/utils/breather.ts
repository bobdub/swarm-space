/** Longest stretch of ledger checking the page does before the screen gets a turn. */
const WORK_SLICE_MS = 8;

/** Let the browser draw and answer input. Timers would crawl in a background tab, messages don't. */
function yieldToPage(): Promise<void> {
  if (typeof MessageChannel === "undefined") return new Promise((resolve) => setTimeout(resolve, 0));
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); resolve(); };
    port2.postMessage(null);
  });
}

/**
 * For long loops on the main thread: call the returned function once per step.
 * It hands back a promise to await once a slice of work is done, and null
 * otherwise, so most steps cost nothing. Waiting on `crypto.subtle` alone does
 * not free the page: thousands of answers in a row still hold it.
 */
export function createBreather(sliceMs = WORK_SLICE_MS): () => Promise<void> | null {
  let since = performance.now();
  return () => {
    if (performance.now() - since < sliceMs) return null;
    return yieldToPage().then(() => { since = performance.now(); });
  };
}
