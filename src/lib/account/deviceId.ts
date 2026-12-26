/**
 * This browser's own name among the devices of an account: random, made here,
 * and never tied to a person. What a device counts for the account goes under
 * it (`accountMirror.ts`), so two devices never write over each other.
 */
const KEY = 'swarm-account-device-id';
let remembered: string | null = null;

export function accountDeviceId(): string {
  try {
    const stored = globalThis.localStorage?.getItem(KEY);
    if (stored) return (remembered = stored);
  } catch { /* storage blocked: the id lasts for this visit */ }
  remembered ??= crypto.randomUUID();
  try { globalThis.localStorage?.setItem(KEY, remembered); } catch { /* storage blocked */ }
  return remembered;
}

/** For tests that play several devices in one process. */
export function _setAccountDeviceIdForTest(id: string | null): void {
  remembered = id;
  try {
    if (id) globalThis.localStorage?.setItem(KEY, id);
    else globalThis.localStorage?.removeItem(KEY);
  } catch { /* storage blocked */ }
}
