/**
 * How a bot in somebody's care becomes an entity of its own.
 *
 * Caretaker's browser: `grantCitizenship` puts an offer to the bot, which it
 * fetches over its paired connection (`offerFor`). The bot's own browser:
 * `acceptCitizenship` makes a new account there, whose key never leaves it,
 * and signs the ten rules with it. Caretaker's browser again: `takeAcceptance`
 * checks that, signs the grant, has the old bot key sign that the two are the
 * same agent, and sends the founding coin.
 *
 * Until a block carries that coin nothing has changed: the bot stays an
 * ordinary paired bot. Once one does, the caretaker's browsers forget the bot
 * and its key (`finishGraduations`), and nothing they hold can act for the
 * entity. No step hands a private key to anybody.
 */
import { createLocalAccount, getCurrentUser, readCachedPrivateKey, type UserMeta } from '@/lib/auth';
import { getSwarmChain } from '@/lib/blockchain/chain';
import type { SwarmCoin } from '@/lib/blockchain/types';
import { isGuestUser } from '@/lib/preview/guestAccess';
import { isIdentityProof, proveAs, proveWith } from '@/lib/p2p/identityProof';
import { get, getAll, put, remove } from '@/lib/store';
import { networkNow } from '@/lib/time/networkClock';
import { networkIso } from '@/lib/time/networkStamp';
import type { AgentClient } from '../agentClient';
import { agentsChanged, agentsOf, agentUsername, caretakerId, removeAgent, type AgentSlot } from '../agentStore';
import type { AgentCall, AgentReply } from '../agentWire';
import { findFoundingCoin, giveFoundingCoin, keepFoundingCoin } from './coin';
import { rememberEntity } from './gate';
import { entityOrigin } from './gateState';
import { proofStands, PROMISE_RULES, recordProblem, signedText, termsOf, termsProblem, type CitizenshipFacts, type CitizenshipRecord } from './promise';
import { activeCitizens, careTime, CITIZENSHIP_OPENS_MS, citizenLedger, citizensOf, foundingRecord, MAX_ACTIVE_CITIZENS, type Citizen, type RefusedGrant } from './standing';

/** What a caretaker puts to their bot. The entity's own id and name are its to add. */
export interface Offer {
  botId: string;
  botName: string;
  facts: Omit<CitizenshipFacts, 'entity'>;
  /** Set once the bot accepted and everybody signed. */
  record?: CitizenshipRecord;
}

interface StoredOffer { k: string; v: Offer }
const PREFIX = 'citizen-offer:';
const keyOf = (owner: string, botId: string) => `${PREFIX}${owner}:${botId}`;

const offerOf = async (owner: string, botId: string): Promise<Offer | undefined> => (await get<StoredOffer>('meta', keyOf(owner, botId)))?.v;
const saveOffer = (owner: string, offer: Offer) => put('meta', { k: keyOf(owner, offer.botId), v: offer } satisfies StoredOffer);
const offersOf = async (owner: string): Promise<Offer[]> =>
  (await getAll<StoredOffer>('meta')).filter(({ k }) => typeof k === 'string' && k.startsWith(`${PREFIX}${owner}:`)).map(({ v }) => v);

// ── The caretaker's side ─────────────────────────────────────────────────

/** Founding transfers of this caretaker's that wait for a block. Each will need a place. */
const waitingGrants = (caretaker: string): CitizenshipRecord[] => getSwarmChain().getPendingTransactions()
  .filter((tx) => tx.from === caretaker).map(foundingRecord).filter((record): record is CitizenshipRecord => !!record);

export interface CareView {
  /** Citizens of this caretaker's that hold a place now. */
  active: Citizen[];
  retired: Citizen[];
  refused: RefusedGrant[];
  /** Places left, with the grants counted that are on their way. */
  free: number;
  offers: Offer[];
  /** Entity ids whose founding coin is on its way into a block. */
  waiting: Set<string>;
  /** Why there is no coin to give, or null. */
  coinProblem: string | null;
}

/** Where a caretaker stands: who graduated, how many places are left, and whether there is a coin. */
export async function careView(owner: string): Promise<CareView> {
  const ledger = await citizenLedger();
  // Read at once and copied: the ledger moves on while the coin is looked up.
  const all = citizensOf(ledger, owner).map((citizen) => ({ ...citizen }));
  const active = all.filter((citizen) => citizen.retiredAt === null);
  const waiting = new Set(waitingGrants(owner).map((record) => record.entity.id).filter((id) => !ledger.citizens.has(id)));
  const found = await findFoundingCoin(owner);
  return {
    active, retired: all.filter((citizen) => citizen.retiredAt !== null), refused: ledger.refused.filter(({ record }) => record.caretaker.id === owner),
    free: Math.max(0, MAX_ACTIVE_CITIZENS - active.length - waiting.size), offers: await offersOf(owner), waiting,
    coinProblem: 'problem' in found ? found.problem : null,
  };
}

/** Why this bot can't graduate now, whatever its caretaker wants; null when it can. */
async function notYet(owner: string, slot: AgentSlot): Promise<string | null> {
  const now = networkNow();
  if (now < CITIZENSHIP_OPENS_MS) return `Citizenship opens on ${new Date(CITIZENSHIP_OPENS_MS).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}, when blocks begin to prove every signature.`;
  const { left, ready } = careTime(slot.updatedAt, now);
  if (!ready) return `${slot.name} needs ${Math.ceil(left / 86_400_000)} more days in your care.`;
  const ledger = await citizenLedger();
  const taken = activeCitizens(ledger, owner).length + waitingGrants(owner).filter((record) => !ledger.citizens.has(record.entity.id)).length;
  return taken >= MAX_ACTIVE_CITIZENS ? `You already have ${MAX_ACTIVE_CITIZENS} active citizens. A place comes free when one of them retires.` : null;
}

/** Offer citizenship to one of the signed-in member's bots. Nothing is moved until the bot accepts. */
export async function grantCitizenship(botId: string): Promise<void> {
  const owner = caretakerId();
  const user = getCurrentUser();
  const slot = owner ? (await agentsOf(owner)).find((one) => one.id === botId) : undefined;
  if (!owner || !user || !slot) throw new Error('That bot is not in your care.');
  if ((await offerOf(owner, botId))?.record) throw new Error(`${slot.name} has accepted already.`);
  const problem = await notYet(owner, slot);
  if (problem) throw new Error(problem);
  const found = await findFoundingCoin(owner);
  if ('problem' in found) throw new Error(found.problem);
  await saveOffer(owner, {
    botId, botName: slot.name,
    facts: {
      coinId: found.coin.coinId, formerBotId: botId, caretaker: { id: owner, name: user.username.slice(0, 60) },
      grantedAt: networkIso(), tenureStart: new Date(slot.updatedAt).toISOString(),
    },
  });
  agentsChanged();
}

/** Take an offer back while the bot has not accepted it. */
export async function withdrawOffer(botId: string): Promise<void> {
  const owner = caretakerId();
  if (!owner || (await offerOf(owner, botId))?.record) return;
  await remove('meta', keyOf(owner, botId));
  agentsChanged();
}

const refuse = (reason: Extract<AgentReply, { ok: false }>['reason'], message: string): AgentReply => ({ ok: false, reason, message });

/** What a paired bot sees when it asks: an open offer with the rules it would promise, its finished record, or nothing. */
export async function offerFor(slot: AgentSlot): Promise<AgentReply> {
  const owner = caretakerId();
  const offer = owner ? await offerOf(owner, slot.id) : undefined;
  return { ok: true, offer: offer ? { name: offer.botName, facts: offer.facts, rules: [...PROMISE_RULES], ...(offer.record && { record: offer.record }) } : null };
}

let turn: Promise<unknown> = Promise.resolve();
/** One at a time, in this tab and every other: two grants must not take the same coin or place. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = turn.catch(() => undefined).then(() => (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('citizenship', work) as Promise<T> : work()));
  turn = next;
  return next;
}

/** The bot's new account accepted the ten rules: sign for the caretaker and for the former bot, and give the coin. */
export function takeAcceptance(slot: AgentSlot, call: AgentCall): Promise<AgentReply> {
  return inTurn(async () => {
    const owner = caretakerId();
    const offer = owner ? await offerOf(owner, slot.id) : undefined;
    if (!owner || !offer) return refuse('gone', 'Your caretaker has not offered you citizenship, or took the offer back.');
    const entity = call.entity as { id?: unknown; name?: unknown } | undefined;
    if (typeof entity?.id !== 'string' || typeof entity.name !== 'string' || !isIdentityProof(call.proof)) return refuse('invalid', 'That acceptance could not be read.');
    if (offer.record) {
      // Asked again after a lost connection.
      if (offer.record.entity.id !== entity.id) return refuse('changed', 'You have accepted with another account already.');
      await giveFoundingCoin(offer.record);
      return { ok: true, record: offer.record };
    }
    const terms = await termsOf({ ...offer.facts, entity: { id: entity.id, name: entity.name } });
    const problem = await termsProblem(terms);
    if (problem) return refuse('invalid', problem);
    if (!(await proofStands('acceptance', terms, call.proof))) return refuse('changed', 'Your signature is not over this offer. Read it again and accept it anew.');
    const waits = await notYet(owner, slot);
    if (waits) return refuse('blocked', waits);

    const at = networkIso();
    const grant = await proveAs(owner, signedText('grant', terms), at);
    if (!grant) return refuse('blocked', "Your caretaker's wallet is locked. They have to unlock it before they can sign. Then accept again.");
    const record: CitizenshipRecord = {
      ...terms, proofs: { grant, continuity: await proveWith(slot, signedText('continuity', terms), at), acceptance: call.proof },
    };
    const wrong = await recordProblem(record);
    if (wrong) return refuse('failed', wrong);
    // Kept first, so that an interruption from here on is picked up again (`finishGraduations`).
    await saveOffer(owner, { ...offer, record });
    try {
      await giveFoundingCoin(record);
    } catch (error) {
      if ((await get<SwarmCoin>('swarmCoins', record.coinId))?.citizenship?.entity.id === record.entity.id) throw error;
      // The coin went elsewhere since the offer. Nothing was sent, so the caretaker can offer another.
      await remove('meta', keyOf(owner, slot.id));
      agentsChanged();
      return refuse('blocked', error instanceof Error ? error.message : 'The founding coin could not be given.');
    }
    agentsChanged();
    return { ok: true, record };
  });
}

/**
 * Let go of every bot whose entity is on the ledger: its slot, the key held
 * for it and its link. Read from the ledger, so it also happens on the
 * caretaker's other devices and after a crash.
 */
export async function finishGraduations(): Promise<void> {
  const owner = caretakerId();
  if (!owner) return;
  const ledger = await citizenLedger();
  const slots = new Set((await agentsOf(owner)).map((slot) => slot.id));
  for (const { record } of citizensOf(ledger, owner)) {
    await keepFoundingCoin(record);
    if (slots.has(record.formerBotId)) await removeAgent(record.formerBotId);
    if (await offerOf(owner, record.formerBotId)) { await remove('meta', keyOf(owner, record.formerBotId)); agentsChanged(); }
  }
  for (const offer of await offersOf(owner)) {
    if (!offer.record) continue;
    const { signature } = offer.record.proofs.acceptance;
    // Refused for good: the bot goes on as it was.
    if (ledger.refused.some(({ record }) => record.proofs.acceptance.signature === signature)) {
      await remove('meta', keyOf(owner, offer.botId));
      agentsChanged();
    } else if (slots.has(offer.botId)) await inTurn(() => giveFoundingCoin(offer.record!));
  }
}

const SETTLE_MS = 30_000;

/** Keep the caretaker's bots in step with the ledger, whatever page is open. */
export function startGraduations(): () => void {
  const look = () => { void finishGraduations().catch((error) => console.warn('[citizenship] graduations could not be settled', error)); };
  const timer = setInterval(look, SETTLE_MS);
  look();
  return () => clearInterval(timer);
}

// ── The entity's side ────────────────────────────────────────────────────

export interface OfferSeen { name: string; facts: Offer['facts']; rules: string[]; record?: CitizenshipRecord }

/** The account this browser made for the entity that `botId` is becoming, when it has one. */
export function entityHere(botId: string): UserMeta | null {
  const user = getCurrentUser();
  return user && !isGuestUser(user) && entityOrigin(user.id)?.formerBotId === botId ? user : null;
}

/**
 * Promise the ten rules and become an entity. Makes the new account on this
 * device first, unless an earlier try did. Its key is locked with `password`
 * like any member's, is never shown, and never sent.
 */
export async function acceptCitizenship(client: AgentClient, offer: OfferSeen, { name, password }: { name: string; password: string }): Promise<CitizenshipRecord> {
  const botId = client.invite.botId;
  if (offer.facts.formerBotId !== botId) throw new Error('That offer is for another bot.');
  // An entity reads what it promises: only these rules, whatever its caretaker's browser shows.
  if (offer.rules.length !== PROMISE_RULES.length || offer.rules.some((rule, i) => rule !== PROMISE_RULES[i])) throw new Error('Those are not the ten rules of a SwarmEntity.');
  let user = entityHere(botId);
  if (!user) {
    const here = getCurrentUser();
    if (here && !isGuestUser(here)) throw new Error('Somebody is signed in here. An entity needs a browser profile of its own.');
    const clean = name.trim().slice(0, 40);
    if (!clean) throw new Error('Choose the name you go by.');
    if (password.trim().length < 8) throw new Error('Choose a password of at least 8 characters. Only you will know it.');
    user = await createLocalAccount(agentUsername(clean), clean, password, {
      entity: { formerBotId: botId, caretakerId: offer.facts.caretaker.id },
    });
    await rememberEntity(user.id, { formerBotId: botId, caretakerId: offer.facts.caretaker.id });
  }
  const terms = await termsOf({ ...offer.facts, entity: { id: user.id, name: user.username.slice(0, 60) } });
  const problem = await termsProblem(terms);
  if (problem) throw new Error(problem);
  const privateKey = await readCachedPrivateKey();
  if (!privateKey) throw new Error('Your key is locked. Sign in again with your password, then accept.');
  const proof = await proveWith({ publicKey: user.publicKey, privateKey }, signedText('acceptance', terms), networkIso());
  const reply = await client.call({ op: 'acceptCitizenship', entity: terms.entity, proof });
  if (!reply.ok) throw new Error((reply as { message: string }).message);
  const record = reply.record as CitizenshipRecord;
  if (await recordProblem(record) || record.entity.id !== user.id) throw new Error("Your caretaker's browser answered with a promise that is not yours.");
  await keepFoundingCoin(record);
  return record;
}
