/**
 * The question every outgoing action asks first. People pass at once. An
 * entity passes once its founding promise and standing were read again
 * (`gate.ts`, loaded only on a device where an entity lives).
 */
import { networkScoped } from '@/lib/blockchain/network';
import { CitizenGateError, entityOrigin, gateState } from './gateState';

/** The signed-in account's id, read without the sign-in code: this is asked from deep inside it. */
function signedIn(): string | undefined {
  try { return (JSON.parse(localStorage.getItem(networkScoped('me')) ?? 'null') as { id?: string } | null)?.id; } catch { return undefined; }
}

/** Throws for an entity that may not act right now. */
export async function assertMayAct(): Promise<void> {
  const id = signedIn();
  if (id && entityOrigin(id)) await (await import('./gate')).passGate(id);
}

/** For code that can't wait: goes by the last reading, and has a new one made. */
export function assertMayActSync(): void {
  const id = signedIn();
  if (!id || !entityOrigin(id)) return;
  void assertMayAct().catch(() => undefined);
  const state = gateState();
  const standing = state.id === id ? state.standing : 'starting';
  if (standing !== 'open') throw new CitizenGateError(standing);
}
