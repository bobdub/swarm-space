/**
 * `fn`, one run at a time. Asked for again meanwhile, however often, it runs
 * once more when it is done, so a burst of news costs two runs and not one for
 * each. Every caller waits for the last run. It never rejects.
 */
export function coalesced(name: string, fn: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let again = false;
  return () => {
    if (running) { again = true; return running; }
    running = (async () => {
      do {
        again = false;
        try { await fn(); } catch (err) { console.warn(`[${name}]`, err); }
      } while (again);
    })().finally(() => { running = null; });
    return running;
  };
}
