import { useSyncExternalStore } from 'react';
import { entityOrigin, GATE_MESSAGES, gateState, onGateChange, type GateState } from '@/lib/agents/citizenship/gateState';

/** Where the gate of the signed-in entity stands; null for a person. */
export function useCitizenGate(userId: string | undefined): GateState | null {
  const state = useSyncExternalStore(onGateChange, gateState);
  if (!userId || !entityOrigin(userId)) return null;
  return state.id === userId ? state : { id: userId, standing: 'starting', message: GATE_MESSAGES.starting };
}
