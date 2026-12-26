/**
 * records — the signed notes behind bounties, airdrops, token drops and vaults.
 *
 * A record only describes: the tokens themselves move in signed ledger
 * transfers (`holdLedger.ts`), and nothing counts before its lock is there.
 * Every record is signed with its author's identity key, and its id is the
 * hash of what it says, so it can't be changed after the fact.
 */
import { computeUserId, sha256 } from '@/lib/crypto';
import type { Vec3 } from '@/lib/brain/earth';
import type { LandWorldId } from '@/lib/brain/worldGround';
import { creatorTokenAmount, creatorTokenUnits } from '@/lib/blockchain/wallets/creatorTokenTips';
import { CREATOR_TOKEN_MAX_SUPPLY } from '@/lib/blockchain/types';
import { canonicalJsonBytes } from '@/lib/utils/canonicalJson';
import { signWithIdentity, signedByOwner } from '@/lib/world/landClaimsStore';

export const MAX_ACTIVE_BOUNTIES = 10;
export const MAX_BOUNTY_CLAIMANTS = 100;
export const MAX_AIRDROP_CLAIMANTS = 500;
export const MAX_AIRDROP_GAME_DAYS = 210;
export const MAX_NAME = 80;
export const MAX_TEXT = 500;
/** Metres over the ground a drop may lie: an upper floor, a deck. */
export const MAX_DROP_LIFT = 200;

interface Base {
  /** Who made and signed it. */
  ownerId: string;
  createdAt: number;
}

interface Hold {
  holdId: string;
  holdPublicKey: string;
}

interface Campaign extends Base, Hold {
  /** The hold's private key, sealed for the owner alone (`holdKeys.ts`). */
  sealedKey: string;
  tokenId: string;
  ticker: string;
  /** Tokens for each person. */
  reward: number;
  /** How many people. */
  slots: number;
}

export interface BountyBody extends Campaign { type: 'bounty'; name: string; task: string; done: string }
export interface AirdropBody extends Campaign { type: 'airdrop'; gameDays: number; endsAt: number }
/** A bounty submission, or an airdrop claim (whose note is empty). */
export interface EntryBody extends Base { type: 'entry'; campaignId: string; note: string }
export interface DeclineBody extends Base { type: 'decline'; campaignId: string; entryId: string }
export interface CancelBody extends Base { type: 'cancel'; campaignId: string }
export interface DropBody extends Base, Hold {
  type: 'drop';
  /** In the clear: whoever finds the drop signs its one transfer with it. */
  holdPrivateKey: string;
  assetId: string;
  ticker: string;
  amount: number;
  world: LandWorldId;
  /** Which way it lies from the middle of its world, in that world's own turning frame. */
  dir: Vec3;
  lift: number;
}
/** A Dragon Master's adventure vault: the rewards for one Roleplay adventure, of any assets. */
export interface VaultBody extends Base, Hold {
  type: 'vault';
  /** The hold's private key, sealed for the owner alone (`holdKeys.ts`). */
  sealedKey: string;
}

/**
 * The rewards of one hosted page (`src/lib/hosted/`). A type of its own, so a
 * Roleplay game never takes it for an adventure vault. Releases without it
 * refuse the record and still accept its transfers.
 */
export interface PageVaultBody extends Omit<VaultBody, 'type'> {
  type: 'page-vault';
  /** The page's full address, `name~ownerId`. */
  page: string;
}

export type RecordBody = BountyBody | AirdropBody | EntryBody | DeclineBody | CancelBody | DropBody | VaultBody | PageVaultBody;
export interface Signed { id: string; signerPublicKey: string; signature: string }
export type Bounty = BountyBody & Signed;
export type Airdrop = AirdropBody & Signed;
export type AnyCampaign = Bounty | Airdrop;
export type Entry = EntryBody & Signed;
export type Decline = DeclineBody & Signed;
export type Cancel = CancelBody & Signed;
export type TokenDrop = DropBody & Signed;
export type AdventureVaultRecord = VaultBody & Signed;
export type PageVaultRecord = PageVaultBody & Signed;
/** A vault its owner alone pays from. */
export type AnyVaultRecord = AdventureVaultRecord | PageVaultRecord;
export type HoldRecord = AnyCampaign | Entry | Decline | Cancel | TokenDrop | AnyVaultRecord;

const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const whole = (v: unknown, lo: number, hi: number): v is number => num(v, lo, hi) && Number.isInteger(v);
const userId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{16}$/.test(v);
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);

/** The whole pool in exact tokens, or null when the numbers don't make one. */
export function poolTotal(reward: number, slots: number): number | null {
  try {
    const units = creatorTokenUnits(reward) * BigInt(slots);
    const total = creatorTokenAmount(units);
    return units > 0n && total <= CREATOR_TOKEN_MAX_SUPPLY ? total : null;
  } catch { return null; }
}

function readCampaign(r: Partial<Campaign>, maxSlots: number) {
  if (!userId(r.holdId) || !text(r.holdPublicKey, 1024) || !text(r.sealedKey, 2048)) return null;
  if (!text(r.tokenId, 128) || !text(r.ticker, 12)) return null;
  if (!whole(r.slots, 1, maxSlots) || !num(r.reward, 0, CREATOR_TOKEN_MAX_SUPPLY) || poolTotal(r.reward, r.slots) === null) return null;
  const { holdId, holdPublicKey, sealedKey, tokenId, ticker, reward, slots } = r;
  return { holdId, holdPublicKey, sealedKey, tokenId, ticker, reward, slots };
}

/** What a record says, rebuilt field by field, or null when any of it is unsound. */
export function readBody(raw: unknown): RecordBody | null {
  const r = raw as Partial<RecordBody> | null;
  if (!r || typeof r !== 'object' || !userId(r.ownerId) || !num(r.createdAt, 1, Number.MAX_SAFE_INTEGER)) return null;
  const base = { ownerId: r.ownerId, createdAt: r.createdAt };
  switch (r.type) {
    case 'bounty': {
      const pool = readCampaign(r, MAX_BOUNTY_CLAIMANTS);
      if (!pool || !text(r.name, MAX_NAME) || !text(r.task, MAX_TEXT) || !text(r.done, MAX_TEXT)) return null;
      return { type: 'bounty', ...base, ...pool, name: r.name, task: r.task, done: r.done };
    }
    case 'airdrop': {
      const pool = readCampaign(r, MAX_AIRDROP_CLAIMANTS);
      if (!pool || !whole(r.gameDays, 1, MAX_AIRDROP_GAME_DAYS) || !num(r.endsAt, r.createdAt, Number.MAX_SAFE_INTEGER)) return null;
      return { type: 'airdrop', ...base, ...pool, gameDays: r.gameDays, endsAt: r.endsAt };
    }
    case 'entry':
      if (!hash(r.campaignId) || typeof r.note !== 'string' || r.note.length > MAX_TEXT) return null;
      return { type: 'entry', ...base, campaignId: r.campaignId, note: r.note };
    case 'decline':
      if (!hash(r.campaignId) || !hash(r.entryId)) return null;
      return { type: 'decline', ...base, campaignId: r.campaignId, entryId: r.entryId };
    case 'cancel':
      return hash(r.campaignId) ? { type: 'cancel', ...base, campaignId: r.campaignId } : null;
    case 'drop': {
      if (!userId(r.holdId) || !text(r.holdPublicKey, 1024) || !text(r.holdPrivateKey, 1024)) return null;
      if (!text(r.assetId, 160) || !text(r.ticker, 32) || !num(r.amount, Number.MIN_VALUE, 1e15)) return null;
      // A world this release doesn't know is kept and passed on; only the drawing layer leaves it out.
      if (!text(r.world, 24) || !num(r.lift, 0, MAX_DROP_LIFT)) return null;
      if (!Array.isArray(r.dir) || r.dir.length !== 3 || !r.dir.every((n) => num(n, -1.001, 1.001))) return null;
      if (Math.abs(Math.hypot(...r.dir) - 1) > 1e-3) return null;
      return {
        type: 'drop', ...base, holdId: r.holdId, holdPublicKey: r.holdPublicKey, holdPrivateKey: r.holdPrivateKey,
        assetId: r.assetId, ticker: r.ticker, amount: r.amount, world: r.world, dir: [r.dir[0], r.dir[1], r.dir[2]], lift: r.lift,
      };
    }
    case 'vault':
      if (!userId(r.holdId) || !text(r.holdPublicKey, 1024) || !text(r.sealedKey, 2048)) return null;
      return { type: 'vault', ...base, holdId: r.holdId, holdPublicKey: r.holdPublicKey, sealedKey: r.sealedKey };
    case 'page-vault':
      if (!userId(r.holdId) || !text(r.holdPublicKey, 1024) || !text(r.sealedKey, 2048)) return null;
      if (!text(r.page, 64) || !/^[a-z0-9-]+~[0-9a-f]{16}$/.test(r.page) || !r.page.endsWith(`~${r.ownerId}`)) return null;
      return { type: 'page-vault', ...base, holdId: r.holdId, holdPublicKey: r.holdPublicKey, sealedKey: r.sealedKey, page: r.page };
    default: return null;
  }
}

export interface Signer { id: string; publicKey: string; privateKey: string }

export async function signRecord<T extends RecordBody>(raw: T, who: Signer): Promise<T & Signed> {
  const body = readBody(raw) as T | null;
  if (!body || body.ownerId !== who.id) throw new Error('Some of these details are not valid.');
  const bytes = canonicalJsonBytes(body);
  return { ...body, id: await sha256(bytes), signerPublicKey: who.publicKey, signature: await signWithIdentity(bytes, who.privateKey) };
}

/** A record as its author signed it, or null. */
export async function verifyRecord(raw: unknown): Promise<HoldRecord | null> {
  const body = readBody(raw);
  const r = raw as Signed;
  if (!body || !hash(r.id) || !text(r.signerPublicKey, 1024) || !text(r.signature, 1024)) return null;
  const bytes = canonicalJsonBytes(body);
  if (await sha256(bytes) !== r.id || !await signedByOwner(bytes, r.signature, r.signerPublicKey, body.ownerId)) return null;
  if ('holdPublicKey' in body && await computeUserId(body.holdPublicKey).catch(() => null) !== body.holdId) return null;
  return { ...body, id: r.id, signerPublicKey: r.signerPublicKey, signature: r.signature } as HoldRecord;
}
