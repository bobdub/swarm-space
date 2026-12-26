/**
 * Where SWARM and another chain first met.
 *
 * The first block mined by either of two linked peers, one on SWARM and one on
 * another chain, is the origin for that chain. This device keeps one origin
 * per connected chain id and never moves it. The record carries the block
 * itself, so anyone can check it without holding the other chain.
 *
 * Read-only: nothing here reaches a ledger, a balance, custody or fork choice.
 */
import { computeUserId } from "@/lib/crypto";
import { CHAIN_ID, networkScoped } from "@/lib/blockchain/network";
import { isNetworkId, SWARM_NETWORK } from "@/lib/blockchain/networkIdentity";
import { BLOCK_VERSION, verifyProducerSignature } from "../blockHeader";
import { calculateHash } from "../crypto";
import { SWARM_CONFIG, type SwarmBlock } from "../types";
import { isStoredBraid } from "./cromoBraidStore";
import type { BraidedCromo } from "./cromoBraider.standalone";

/** SWARM's first block, pinned by `chainSeparation.test.ts`. */
export const SWARM_GENESIS_HASH = "cc1e0d68b02921c4e4486d7c978234c9784cb52597df9f0b6c77d9394ab115eb";
export const CROSS_CHAIN_STORE_KEY = networkScoped("swarm-cross-chain-origins-v1");
export const CROSS_CHAIN_EVENT = "cross-chain-updated";
/** Origins are never evicted, so a full list takes no new chain. */
export const MAX_LINKED_CHAINS = 32;
/** A larger block (one full of engraved files) can't be an origin; the next one is. */
export const MAX_ORIGIN_BLOCK_CHARS = 32 * 1024;
const MAX_GENESIS_CHARS = 2 * 1024;

export interface CrossChainOrigin {
  /** Genesis of the chain that is not SWARM. It names that chain. */
  genesis: SwarmBlock;
  /** The chain the block was mined on: SWARM, or the one `genesis` names. */
  minedOn: string;
  block: SwarmBlock;
}

export interface LinkedChain {
  origin: CrossChainOrigin;
  /** The newest braid counted forward from the origin. */
  braid?: BraidedCromo;
}

/** The chain an origin links to SWARM. */
export function linkedChainId(origin: CrossChainOrigin): string {
  return origin.genesis.network!.chainId;
}

/** The chain on the far side of an origin, seen from this device. */
export function connectedChainId(origin: CrossChainOrigin): string {
  return CHAIN_ID === SWARM_NETWORK.chainId ? linkedChainId(origin) : SWARM_NETWORK.chainId;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const sizeOf = (v: unknown) => JSON.stringify(v)?.length ?? Infinity;

/** True when `block` is an intact genesis of a chain other than SWARM, naming `chainId`. */
export async function isForeignGenesis(block: unknown, chainId: unknown): Promise<boolean> {
  try {
    if (!isRecord(block) || sizeOf(block) > MAX_GENESIS_CHARS) return false;
    const genesis = block as unknown as SwarmBlock;
    return isNetworkId(chainId) && chainId !== SWARM_NETWORK.chainId
      && genesis.index === 0 && Array.isArray(genesis.transactions) && genesis.transactions.length === 0
      && genesis.network?.chainId === chainId
      && typeof genesis.network.name === "string" && typeof genesis.network.ticker === "string"
      && await calculateHash(genesis) === genesis.hash;
  } catch {
    return false;
  }
}

/** Rebuild an origin from untrusted data. Null unless the block proves its own hash, work, chain and producer. */
export async function readOrigin(value: unknown): Promise<CrossChainOrigin | null> {
  try {
    if (!isRecord(value) || !isRecord(value.block) || !isRecord(value.genesis)) return null;
    const genesis = value.genesis as unknown as SwarmBlock;
    const block = value.block as unknown as SwarmBlock;
    const minedOn = value.minedOn;
    if (!await isForeignGenesis(genesis, genesis.network?.chainId)) return null;
    if (minedOn !== SWARM_NETWORK.chainId && minedOn !== genesis.network!.chainId) return null;
    if (sizeOf(block) > MAX_ORIGIN_BLOCK_CHARS) return null;
    if (block.version !== BLOCK_VERSION || !Number.isSafeInteger(block.index) || block.index < 1) return null;
    if (!Number.isFinite(Date.parse(block.timestamp)) || typeof block.producerSignature !== "string") return null;
    // The reward inside the block is what says which chain it was mined on.
    const rewards = Array.isArray(block.transactions) ? block.transactions.filter((tx) => tx.type === "mining_reward") : [];
    if (!rewards.length || rewards.some((tx) => tx.chainId !== minedOn)) return null;
    const { producer } = block;
    if (!producer || await computeUserId(producer.publicKey) !== producer.userId) return null;
    if (!(block.difficulty >= SWARM_CONFIG.difficulty) || !block.hash.startsWith("0".repeat(Math.min(block.difficulty, 65)))) return null;
    if (await calculateHash(block) !== block.hash) return null;
    if (!await verifyProducerSignature(producer.publicKey, block.producerSignature, block.hash)) return null;
    return { genesis, minedOn: minedOn as string, block };
  } catch {
    return null;
  }
}

/** Of two blocks mined at the same moment, both peers pick the same one. */
export function earlierOrigin(a: CrossChainOrigin, b: CrossChainOrigin): CrossChainOrigin {
  const gap = Date.parse(a.block.timestamp) - Date.parse(b.block.timestamp);
  return gap < 0 || (gap === 0 && a.block.hash <= b.block.hash) ? a : b;
}

/** Used only when this browser refuses to store anything. */
let unsaved: Record<string, LinkedChain> = {};

/** Read from storage each time, because another tab may have settled an origin. */
function readAll(): Record<string, LinkedChain> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CROSS_CHAIN_STORE_KEY) ?? "{}");
    if (!isRecord(parsed)) return { ...unsaved };
    const kept: Record<string, LinkedChain> = { ...unsaved };
    for (const [chainId, entry] of Object.entries(parsed)) {
      if (!isNetworkId(chainId) || !isRecord(entry) || !isRecord(entry.origin)) continue;
      const origin = entry.origin as unknown as CrossChainOrigin;
      if (typeof origin.block?.hash !== "string" || typeof origin.genesis?.network?.chainId !== "string") continue;
      kept[chainId] = { origin, ...(isStoredBraid(entry.braid) ? { braid: entry.braid } : {}) };
    }
    return kept;
  } catch {
    return { ...unsaved };
  }
}

function save(chainId: string, entry: LinkedChain): void {
  const all = { ...readAll(), [chainId]: entry };
  try {
    localStorage.setItem(CROSS_CHAIN_STORE_KEY, JSON.stringify(all));
    unsaved = {};
  } catch {
    unsaved = all;
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CROSS_CHAIN_EVENT));
}

export function getLinkedChains(): Array<LinkedChain & { chainId: string }> {
  return Object.entries(readAll()).map(([chainId, entry]) => ({ chainId, ...entry }));
}

export function getOrigin(chainId: string): CrossChainOrigin | null {
  return readAll()[chainId]?.origin ?? null;
}

/**
 * Keep `origin` for its connected chain, unless one is already kept. Returns
 * the one that stands, or null when the list is full. Pass only an origin that
 * came from `readOrigin`.
 */
export function settleOrigin(origin: CrossChainOrigin): CrossChainOrigin | null {
  const chainId = connectedChainId(origin);
  const all = readAll();
  if (all[chainId]) return all[chainId].origin;
  if (Object.keys(all).length >= MAX_LINKED_CHAINS) return null;
  save(chainId, { origin });
  return origin;
}

/** Keep the newest braid beside its origin. The origin itself is left as it was. */
export function keepCrossChainBraid(chainId: string, originHash: string, braid: BraidedCromo): void {
  const entry = readAll()[chainId];
  if (!entry || entry.origin.block.hash !== originHash || entry.braid?.cromoId === braid.cromoId) return;
  save(chainId, { origin: entry.origin, braid });
}
