/**
 * Which accounts on this device are entities, and whether the gate
 * (`gate.ts`) last found their promise to hold. Light enough for the sign-in
 * code and every screen to ask at once; anything that acts asks `gate.ts`.
 */
import { networkScoped } from '@/lib/blockchain/network';

/** Where an entity came from, noted when its account is made, before any block can show it. */
export interface EntityOrigin { formerBotId: string; caretakerId: string }

export const isEntityOrigin = (value: unknown): value is EntityOrigin =>
  typeof (value as EntityOrigin | undefined)?.formerBotId === 'string' && typeof (value as EntityOrigin).caretakerId === 'string';

export type GateStanding = 'starting' | 'waiting' | 'refused' | 'invalid' | 'behind' | 'retired' | 'open';
export interface GateState { id: string; standing: GateStanding; message: string }

export const GATE_MESSAGES: Record<GateStanding, string> = {
  starting: 'Reading your founding coin before anything else opens.',
  waiting: 'Your founding coin is not in a block yet. Your member features open once it is.',
  refused: 'Your citizenship was refused: your former caretaker already had three active citizens. It never takes effect later.',
  invalid: 'Your founding coin could not be read or does not check out, so nothing you would sign can go out.',
  behind: 'The ledger on this device shows nothing of yours for 15 days and may be out of date. It has to catch up first.',
  retired: 'This entity signed nothing for 15 days and is retired for good. Its history and its coin stay as they are.',
  open: 'Your promise was read and holds.',
};

export class CitizenGateError extends Error {
  constructor(readonly standing: GateStanding) { super(GATE_MESSAGES[standing]); this.name = 'CitizenGateError'; }
}

const KEY = networkScoped('swarm-entities');
let origins: Record<string, EntityOrigin> | null = null;
let state: GateState = { id: '', standing: 'starting', message: GATE_MESSAGES.starting };
const listeners = new Set<() => void>();

function held(): Record<string, EntityOrigin> {
  if (origins) return origins;
  try {
    const read = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    origins = read && typeof read === 'object' ? read as Record<string, EntityOrigin> : {};
  } catch { origins = {}; }
  return origins;
}

/** Where this account came from, when it is an entity's; undefined for a person. */
export const entityOrigin = (id: string | undefined): EntityOrigin | undefined => (id ? held()[id] : undefined);

/** From now on this account only acts through the gate. Nothing unmarks it. */
export function markEntity(id: string, origin: EntityOrigin): void {
  origins = { ...held(), [id]: { formerBotId: origin.formerBotId, caretakerId: origin.caretakerId } };
  try { localStorage.setItem(KEY, JSON.stringify(origins)); } catch { /* the copy in the store stays */ }
}

export const gateState = (): GateState => state;
export function setGateState(id: string, standing: GateStanding): boolean {
  if (state.id === id && state.standing === standing) return false;
  state = { id, standing, message: GATE_MESSAGES[standing] };
  for (const fn of [...listeners]) fn();
  return true;
}
export function onGateChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Whether this account may be shown member features: always for a person, and for an entity while its promise holds. */
export const gateOpenFor = (id: string | undefined): boolean => !entityOrigin(id) || (state.id === id && state.standing === 'open');
