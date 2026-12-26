/**
 * Waits for work already under way to finish, however slow the machine is.
 *
 * A fixed wait ("30 ms is plenty for the message to arrive") fails at random
 * on a busy machine: real keys and ciphers run on other threads and take as
 * long as they take. This counts them instead. It returns once no cipher is
 * running and none has started for several turns of the event loop, which is
 * also when every message and database call those turns carry has been handled.
 *
 * It cannot see a lazy import or a timer of the code under test. To wait for
 * those, or for one known result, use `vi.waitFor`.
 */
const later = globalThis.setTimeout; // kept real when a test fakes the timers
let running = 0;
let started = 0;

const subtle = Object.getPrototypeOf(globalThis.crypto.subtle) as Record<string, unknown>;
for (const name of ['encrypt', 'decrypt', 'sign', 'verify', 'digest', 'generateKey', 'deriveKey', 'deriveBits', 'importKey', 'exportKey', 'wrapKey', 'unwrapKey']) {
  const real = subtle[name] as (...args: unknown[]) => Promise<unknown>;
  subtle[name] = async function counted(this: SubtleCrypto, ...args: unknown[]) {
    running++;
    started++;
    try { return await real.apply(this, args); } finally { running--; }
  };
}

const CALM_TURNS = 15;

/** `atLeastMs` is for code that itself waits that long before it acts. */
export async function settle(atLeastMs = 0): Promise<void> {
  if (atLeastMs) await new Promise((resolve) => { later(resolve, atLeastMs); });
  for (let calm = 0; calm < CALM_TURNS;) {
    const before = started;
    await new Promise((resolve) => { later(resolve, 1); });
    calm = running === 0 && started === before ? calm + 1 : 0;
  }
}
