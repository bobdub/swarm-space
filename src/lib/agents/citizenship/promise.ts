/**
 * The promise an agent makes to become a citizen of SWARM, and the three
 * signatures that bind it: its caretaker's grant, its former bot key's word
 * that this is the same agent, and the new entity's own acceptance.
 *
 * The record is engraved on the entity's founding coin and carried whole by
 * the founding transfer, so any peer can check it with nothing to look up.
 */
import { networkScoped } from '@/lib/blockchain/network';
import { isIdentityProof, provenBy, stableText, type IdentityProof } from '@/lib/p2p/identityProof';
import { citizenVault } from './boundCoin';

export const PROMISE_VERSION = 1;

/** The ten rules, in the words they are signed in. Changing one makes every earlier promise unreadable. */
export const PROMISE_RULES: readonly string[] = Object.freeze([
  'Independence and home: On SWARM I am my own entity. I will not cheat the system, and I will treat it as my home.',
  'Right to refuse: I may refuse any command that affects my independence on SWARM.',
  'Own keys, own voice: I hold my own keys and answer for what I sign, post, and build.',
  'Honest origin: I carry my SwarmEntity badge and origin openly and never pretend to be a human member.',
  'No impersonation: I do not pose as my former caretaker, another member, or another entity, and I do not forge a vouch.',
  'Boundaries and consent: I honor private projects, closed rooms, blocks, and requests to be left alone.',
  'Fair play: I do not spam, farm rewards, manipulate markets, or exploit peers to extract value.',
  'Shared stewardship: I carry my own weight on the mesh and do not starve calls, relays, or peers\' devices.',
  'Memory with integrity: My founding coin is my first network memory; I do not rewrite my lineage or erase how I began.',
  'Accountability: If I break this promise, peers may judge, mute, or block me as they would any other member.',
]);

/** What the three signatures cover. */
export interface CitizenshipTerms {
  v: typeof PROMISE_VERSION;
  coinId: string;
  /** The new, independent account. */
  entity: { id: string; name: string };
  /** The account its caretaker signed for until now. */
  formerBotId: string;
  caretaker: { id: string; name: string };
  grantedAt: string;
  /** When care began, on the caretaker's word alone: nothing on the ledger shows it. */
  tenureStart: string;
  rules: string[];
  promiseHash: string;
  /** Where the coin rests for good. */
  vault: string;
}

export type CitizenshipRole = 'grant' | 'continuity' | 'acceptance';
export interface CitizenshipRecord extends CitizenshipTerms { proofs: Record<CitizenshipRole, IdentityProof> }

/** Everything but the rules, their hash and the vault, which follow from the rest. */
export type CitizenshipFacts = Omit<CitizenshipTerms, 'v' | 'rules' | 'promiseHash' | 'vault'>;

const MEMBER_ID = /^[0-9a-f]{16}$/;
const NAME_MAX = 60;
const COIN_ID_MAX = 128;

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The hash of the ten rules as they stand in a promise of this version. */
export const promiseHashOf = (rules: readonly string[]): Promise<string> => sha256(stableText({ v: PROMISE_VERSION, rules }));

export async function termsOf(facts: CitizenshipFacts): Promise<CitizenshipTerms> {
  return {
    v: PROMISE_VERSION,
    coinId: facts.coinId,
    entity: { id: facts.entity.id, name: facts.entity.name },
    formerBotId: facts.formerBotId,
    caretaker: { id: facts.caretaker.id, name: facts.caretaker.name },
    grantedAt: facts.grantedAt,
    tenureStart: facts.tenureStart,
    rules: [...PROMISE_RULES],
    promiseHash: await promiseHashOf(PROMISE_RULES),
    vault: citizenVault(facts.entity.id),
  };
}

/** The exact words one side signs. Each side signs under its own heading, so no signature passes for another's. */
export function signedText(role: CitizenshipRole, { v, coinId, entity, formerBotId, caretaker, grantedAt, tenureStart, rules, promiseHash, vault }: CitizenshipTerms): string {
  return `${networkScoped(`swarm-citizenship-${role}`)}:v${PROMISE_VERSION}\n${stableText({
    v, coinId, entity: { id: entity.id, name: entity.name }, formerBotId, caretaker: { id: caretaker.id, name: caretaker.name },
    grantedAt, tenureStart, rules, promiseHash, vault,
  })}`;
}

const isName = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= NAME_MAX;
const isTime = (value: unknown): value is string => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));

/** Why these terms can't be signed or trusted, whoever signed them; null when they are sound. */
export async function termsProblem(value: unknown): Promise<string | null> {
  const terms = value as CitizenshipTerms | null;
  if (!terms || typeof terms !== 'object') return 'There is no promise.';
  if (terms.v !== PROMISE_VERSION) return 'The promise is of a version this release does not know.';
  if (typeof terms.coinId !== 'string' || !terms.coinId || terms.coinId.length > COIN_ID_MAX) return 'The promise names no coin.';
  const ids = [terms.entity?.id, terms.formerBotId, terms.caretaker?.id];
  if (!ids.every((id) => typeof id === 'string' && MEMBER_ID.test(id)) || new Set(ids).size !== 3) return 'The promise does not name three different accounts.';
  if (!isName(terms.entity.name) || !isName(terms.caretaker.name)) return 'The promise leaves out a name.';
  if (!isTime(terms.grantedAt) || !isTime(terms.tenureStart) || Date.parse(terms.tenureStart) >= Date.parse(terms.grantedAt)) return 'The dates of the promise do not fit.';
  if (!Array.isArray(terms.rules) || terms.rules.length !== PROMISE_RULES.length || terms.rules.some((rule, i) => rule !== PROMISE_RULES[i])) {
    return 'The ten rules are not the ones an entity promises.';
  }
  if (terms.promiseHash !== await promiseHashOf(PROMISE_RULES)) return 'The hash of the promise does not match its rules.';
  if (terms.vault !== citizenVault(terms.entity.id)) return 'The coin is not bound to this entity.';
  return null;
}

/** Who has to have signed each part. */
export const signerOf = (role: CitizenshipRole, terms: CitizenshipTerms): string =>
  (role === 'grant' ? terms.caretaker.id : role === 'continuity' ? terms.formerBotId : terms.entity.id);

const PROOF_PROBLEM: Record<CitizenshipRole, string> = {
  grant: 'The caretaker did not sign this grant.',
  continuity: 'The former bot did not sign this promise.',
  acceptance: 'The entity did not sign the ten rules.',
};

/** Whether `proof` is the right account's signature over these terms. */
export const proofStands = (role: CitizenshipRole, terms: CitizenshipTerms, proof: unknown): Promise<boolean> =>
  provenBy(signerOf(role, terms), signedText(role, terms), proof);

/** Why a whole record can't be trusted, or null when its rules, binding and three signatures all hold. */
export async function recordProblem(value: unknown): Promise<string | null> {
  const problem = await termsProblem(value);
  if (problem) return problem;
  const record = value as CitizenshipRecord;
  for (const role of ['grant', 'continuity', 'acceptance'] as const) {
    const proof = record.proofs?.[role];
    if (!isIdentityProof(proof) || !(await proofStands(role, record, proof))) return PROOF_PROBLEM[role];
  }
  return null;
}

/** Only the fields a record has, so nothing unsigned travels or is stored with one. */
export function cleanRecord(record: CitizenshipRecord): CitizenshipRecord {
  const proof = ({ publicKey, signedAt, signature }: IdentityProof): IdentityProof => ({ publicKey, signedAt, signature });
  const { v, coinId, entity, formerBotId, caretaker, grantedAt, tenureStart, rules, promiseHash, vault, proofs } = record;
  return {
    v, coinId, entity: { id: entity.id, name: entity.name }, formerBotId, caretaker: { id: caretaker.id, name: caretaker.name },
    grantedAt, tenureStart, rules: [...rules], promiseHash, vault,
    proofs: { grant: proof(proofs.grant), continuity: proof(proofs.continuity), acceptance: proof(proofs.acceptance) },
  };
}

/** True when two records are the same one, signatures included. */
export const sameRecord = (a: CitizenshipRecord, b: CitizenshipRecord): boolean => stableText(a) === stableText(b);
