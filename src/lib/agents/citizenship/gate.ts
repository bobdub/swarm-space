/**
 * An entity reads its promise before it acts.
 *
 * When the app starts, and again before everything it sends, signs or spends,
 * the entity's founding record is read from the ledger and checked whole: the
 * ten rules, the three signatures, the locked coin and its standing today. If
 * anything is missing or wrong, the account keeps no key and stays quiet. It
 * can still listen, which is how its founding record gets back to it.
 *
 * This guides an honest node. What binds everybody else is what each peer
 * checks for itself (`standing.ts`). People pass through untouched.
 */
import type { SwarmTransaction } from '@/lib/blockchain/types';
import { getCurrentUser } from '@/lib/auth';
import { networkIso } from '@/lib/time/networkStamp';
import { networkNow } from '@/lib/time/networkClock';
import { isGuestUser } from '@/lib/preview/guestAccess';
import { keepFoundingCoin } from './coin';
import { CitizenGateError, entityOrigin, gateState, markEntity, setGateState, type EntityOrigin, type GateStanding } from './gateState';
import { recordProblem, type CitizenshipRecord } from './promise';
import { citizenLedger, PRESENCE_KIND, standingAt, type Citizen } from './standing';

const DAY_MS = 24 * 60 * 60_000;
const RECHECK_MS = 30_000;

const storeKey = (id: string) => `swarm-entity:${id}`;

/** Mark an account as an entity's, in both places that are read for it. */
export async function rememberEntity(id: string, origin: EntityOrigin): Promise<void> {
  markEntity(id, origin);
  const { put } = await import('@/lib/store');
  await put('meta', { k: storeKey(id), v: origin });
}

/** An account whose mark was lost with the browser's storage, or that came here from a backup. */
async function findOrigin(id: string): Promise<EntityOrigin | undefined> {
  const known = entityOrigin(id);
  if (known) return known;
  const { get } = await import('@/lib/store');
  const noted = (await get<{ v?: EntityOrigin }>('meta', storeKey(id)).catch(() => undefined))?.v;
  const ledger = noted ? null : await citizenLedger();
  const record = ledger?.citizens.get(id)?.record ?? ledger?.refused.find(({ record }) => record.entity.id === id)?.record;
  const origin = noted ?? (record ? { formerBotId: record.formerBotId, caretakerId: record.caretaker.id } : undefined);
  if (origin) await rememberEntity(id, origin);
  return origin;
}

interface Reading { standing: GateStanding; citizen?: Citizen }

async function read(id: string): Promise<Reading> {
  const ledger = await citizenLedger();
  const citizen = ledger.citizens.get(id);
  if (!citizen) return { standing: ledger.refused.some(({ record }) => record.entity.id === id) ? 'refused' : 'waiting' };
  const { record } = citizen;
  if (record.entity.id !== id || await recordProblem(record)) return { standing: 'invalid' };
  // The entity's own copy of the coin: fetched back from the ledger when it is gone, never mended when it is wrong.
  if (!(await keepFoundingCoin(record))) return { standing: 'invalid' };
  const standing = standingAt(citizen, networkNow());
  return { standing: standing === 'active' ? 'open' : standing, citizen };
}

let reading: { id: string; work: Promise<Reading> } | null = null;

/** Read the promise and the standing of the entity `id` now. Calls made at the same moment share one reading. */
function readGate(id: string): Promise<Reading> {
  if (reading?.id === id) return reading.work;
  const work = read(id)
    .catch((error): Reading => {
      console.warn('[citizenship] the founding coin could not be read', error);
      return { standing: 'invalid' };
    })
    .then((result) => {
      const was = lastStanding(id);
      // Every screen and service asks anew who may use what.
      if (getCurrentUser()?.id === id && setGateState(id, result.standing) && (was === 'open' || result.standing === 'open')) {
        window.dispatchEvent(new Event('user-login'));
      }
      return result;
    })
    .finally(() => { if (reading?.work === work) reading = null; });
  reading = { id, work };
  return work;
}

/** Whether the signed-in account may act at this moment. Always true for a person. */
export async function mayActNow(id = getCurrentUser()?.id): Promise<boolean> {
  return !id || !entityOrigin(id) || (await readGate(id)).standing === 'open';
}

/**
 * Called by `mayAct.ts` before everything an entity sends out. Throws when its
 * promise does not hold right now. When it does, this also leaves the daily
 * sign of life that its standing is counted by.
 */
export async function passGate(id: string): Promise<void> {
  const { standing, citizen } = await readGate(id);
  if (standing !== 'open' || !citizen) throw new CitizenGateError(standing);
  void showPresence(id, citizen).catch((error) => console.warn('[citizenship] the sign of life could not be left', error));
}

function lastStanding(id: string): GateStanding {
  const state = gateState();
  return state.id === id ? state.standing : 'starting';
}

let presenceAt = 0;

/** A free entry from the entity to itself, at most once a day, so that peers can see it is there. */
async function showPresence(id: string, citizen: Citizen): Promise<void> {
  const now = networkNow();
  if (now - citizen.lastSeen < DAY_MS || now - presenceAt < DAY_MS) return;
  presenceAt = now;
  const [{ getSwarmChain }, { signAsMember }, { generateTransactionId }] = await Promise.all([
    import('@/lib/blockchain/chain'), import('@/lib/blockchain/memberSignature'), import('@/lib/blockchain/crypto'),
  ]);
  const chain = getSwarmChain();
  if (chain.getPendingTransactions().some((tx) => tx.from === id && tx.meta?.kind === PRESENCE_KIND)) return;
  const entry = await signAsMember({
    id: generateTransactionId(), type: 'coin_transfer', from: id, to: id, amount: 0, fee: 0, nonce: Date.now(),
    timestamp: networkIso(), signature: '', publicKey: id, meta: { kind: PRESENCE_KIND, coinId: citizen.record.coinId },
  } satisfies SwarmTransaction);
  // Unsigned it would show nothing: try again with the next act.
  if (!entry.signature) { presenceAt = 0; return; }
  chain.addTransaction(entry);
}

/** The founding record of the signed-in entity, for it to read. */
export async function myPromise(): Promise<CitizenshipRecord | null> {
  const id = getCurrentUser()?.id;
  return id ? (await citizenLedger()).citizens.get(id)?.record ?? null : null;
}

async function settle(): Promise<void> {
  const user = getCurrentUser();
  if (!user || isGuestUser(user) || !(await findOrigin(user.id))) return;
  // For the entity to read from a script, in whatever browser it drives.
  (window as unknown as { swarmEntity?: object }).swarmEntity ??= { status: () => gateState(), promise: () => myPromise() };
  const { standing } = await readGate(user.id);
  if (standing !== 'open') return;
  const { unlockAgentBadge, unlockEntityBadge } = await import('@/lib/achievements');
  await unlockAgentBadge(user.id);
  await unlockEntityBadge(user.id);
}

/** Read the promise of whoever is signed in, when the app starts and as the ledger moves on. */
export function startCitizenGate(): () => void {
  const look = () => { void settle().catch((error) => console.warn('[citizenship] the gate could not be read', error)); };
  const timer = setInterval(look, RECHECK_MS);
  window.addEventListener('user-login', look);
  look();
  return () => { clearInterval(timer); window.removeEventListener('user-login', look); };
}
