/**
 * Lets a SWARM peer and a peer on another chain agree on an origin block and
 * braid their chains forward from it. See `crossChainOrigin.ts` for the record.
 *
 * Ledger messages are named per chain, so the two never hear each other's
 * blocks. These messages have one name on every chain, and carry no entry that
 * any ledger reads.
 *
 *   hello    who I am: my chain id, and its genesis unless it is SWARM
 *   origins  to a peer on my own chain: the origins I keep
 *   origin   to a peer on the other side: the one I keep, or the one I propose
 *   strand   what my chain added from the origin on
 */
import { computeUserId } from "@/lib/crypto";
import { CHAIN_ID, IS_SWARM } from "@/lib/blockchain/network";
import { SWARM_NETWORK } from "@/lib/blockchain/networkIdentity";
import { networkNow } from "@/lib/time/networkClock";
import { verifyProducerSignature } from "../blockHeader";
import { FUTURE_LIMIT_MS } from "../chainCatchup";
import type { SwarmBlock } from "../types";
import { deriveStrandId, weaveStrandBraid, type CromoAnchor, type CromoStrand } from "./cromoBraider.standalone";
import {
  connectedChainId, earlierOrigin, getLinkedChains, getOrigin, isForeignGenesis, keepCrossChainBraid,
  linkedChainId, MAX_LINKED_CHAINS, readOrigin, settleOrigin, SWARM_GENESIS_HASH, type CrossChainOrigin,
} from "./crossChainOrigin";

/** The same on every chain, unlike ledger messages. */
export const CROSS_CHAIN_MESSAGE = "cross-chain";
/** Producers named per strand, newest first. */
export const MAX_STRAND_PRODUCERS = 32;

interface StrandProducer { publicKey: string; userId: string; index: number; hash: string; signature: string }
/** What a chain added from the origin on, small enough to send with every block. */
export interface StrandReport { headHash: string; blockCount: number; producers: StrandProducer[] }

interface Link { chainId: string; genesis: SwarmBlock | null }

export interface CrossChainDeps {
  send(peerId: string, message: Record<string, unknown>): void;
  /** This device's own validated chain. */
  getChain(): SwarmBlock[];
}

/** Blocks a chain added from the origin on: from the origin block itself, or on the other chain from its moment. */
export function reportStrand(chain: SwarmBlock[], chainId: string, origin: CrossChainOrigin): StrandReport {
  const from = Date.parse(origin.block.timestamp);
  const counts = (block: SwarmBlock) => chainId === origin.minedOn
    ? block.index >= origin.block.index
    : block.index > 0 && Date.parse(block.timestamp) >= from;
  const producers = new Map<string, StrandProducer>();
  let blockCount = 0;
  for (let i = chain.length - 1; i >= 0 && counts(chain[i]); i--) {
    blockCount += 1;
    const { producer, producerSignature, index, hash } = chain[i];
    if (!producer || typeof producerSignature !== "string" || producers.has(producer.publicKey)) continue;
    if (producers.size < MAX_STRAND_PRODUCERS) producers.set(producer.publicKey, { ...producer, index, hash, signature: producerSignature });
  }
  return { headHash: chain[chain.length - 1]?.hash ?? "", blockCount, producers: [...producers.values()] };
}

/** Rebuild a strand from a report, checking every signature here. Null when it is malformed. */
export async function strandFromReport(value: unknown, genesisHash: string): Promise<CromoStrand | null> {
  const report = value as StrandReport | null;
  if (!report || typeof report !== "object" || typeof report.headHash !== "string" || !/^[a-f0-9]{64}$/.test(report.headHash)) return null;
  if (!Number.isSafeInteger(report.blockCount) || report.blockCount < 0) return null;
  if (!Array.isArray(report.producers) || report.producers.length > Math.min(MAX_STRAND_PRODUCERS, report.blockCount)) return null;
  const anchors = new Map<string, CromoAnchor>();
  for (const p of report.producers) {
    if (!p || typeof p.publicKey !== "string" || p.publicKey.length > 512 || !Number.isSafeInteger(p.index) || p.index < 0) return null;
    if (typeof p.hash !== "string" || typeof p.signature !== "string") return null;
    const named = await computeUserId(p.publicKey).catch(() => null);
    anchors.set(p.publicKey, {
      publicKey: p.publicKey,
      isLockedAuthority: named === p.userId && await verifyProducerSignature(p.publicKey, p.signature, p.hash),
      lastActiveBlockHeight: p.index,
    });
  }
  const list = [...anchors.values()];
  const strandId = await deriveStrandId([...list.map((a) => a.publicKey), report.headHash], genesisHash);
  return { strandId, headHash: report.headHash, blockCount: report.blockCount, anchors: list };
}

/** Mined just now, so it can still be proposed. An origin already settled never expires. */
function isLive(origin: CrossChainOrigin): boolean {
  return Math.abs(Date.parse(origin.block.timestamp) - networkNow()) <= FUTURE_LIMIT_MS;
}

export class CrossChainLink {
  private links = new Map<string, Link>();
  /** Blocks this device mined, waiting for the other side to agree. By connected chain id. */
  private proposals = new Map<string, CrossChainOrigin>();
  /** Origins peers on our own chain keep. Used only once this device meets that chain itself. */
  private heard = new Map<string, CrossChainOrigin>();
  /** The other chain's strand as last reported and checked here, by connected chain id. */
  private strands = new Map<string, { peerId: string; strand: CromoStrand }>();
  private work = new Map<string, Promise<void>>();

  constructor(private readonly deps: CrossChainDeps) {}

  /** A connection opened. The peer's chain is not known yet, so this goes to everyone. */
  greet(peerId: string): void {
    this.send(peerId, { kind: "hello", chainId: CHAIN_ID, ...(IS_SWARM ? {} : { genesis: this.deps.getChain()[0] }) });
  }

  forget(peerId: string): void {
    this.links.delete(peerId);
    for (const [chainId, held] of this.strands) if (held.peerId === peerId) this.strands.delete(chainId);
  }

  /** One message at a time per peer, in the order they came. */
  receive(peerId: string, message: Record<string, unknown>): Promise<void> {
    return this.inTurn(`peer:${peerId}`, () => this.handle(peerId, message));
  }

  private inTurn(key: string, job: () => Promise<void>): Promise<void> {
    const next = (this.work.get(key) ?? Promise.resolve()).then(job).catch(() => { /* diagnostic only */ });
    this.work.set(key, next);
    return next.finally(() => { if (this.work.get(key) === next) this.work.delete(key); });
  }

  /** This device mined a block. It is offered as the origin to every linked chain that has none. */
  async mined(block: SwarmBlock): Promise<void> {
    for (const [peerId, link] of this.links) {
      if (!this.isAcross(link) || getOrigin(link.chainId)) continue;
      const genesis = link.genesis ?? this.deps.getChain()[0];
      let offer = this.proposal(link.chainId);
      if (!offer) {
        const fresh = await readOrigin({ genesis, minedOn: CHAIN_ID, block });
        if (!fresh) continue;
        offer = fresh;
        this.proposals.set(link.chainId, offer);
      }
      if (offer.genesis.hash === genesis.hash) this.send(peerId, { kind: "origin", origin: offer, settled: false });
    }
    await this.chainMoved();
  }

  /** Our chain has a new tip: tell the peers we already share an origin with, and braid again. */
  async chainMoved(): Promise<void> {
    for (const [peerId, link] of this.links) if (this.isAcross(link)) this.sendStrand(peerId, link);
    await Promise.all([...this.strands.keys()].map((chainId) => this.weave(chainId)));
  }

  private async handle(peerId: string, message: Record<string, unknown>): Promise<void> {
    if (message.kind === "hello") return this.meet(peerId, message);
    const link = this.links.get(peerId);
    if (!link) return;
    if (message.kind === "origins" && !this.isAcross(link)) return this.hear(peerId, message.origins);
    if (!this.isAcross(link)) return;
    if (message.kind === "origin") return this.consider(peerId, link, message);
    if (message.kind === "strand") return this.hearStrand(peerId, link, message);
  }

  private async meet(peerId: string, message: Record<string, unknown>): Promise<void> {
    const { chainId, genesis } = message;
    if (chainId === CHAIN_ID) {
      if (!IS_SWARM && (genesis as SwarmBlock | undefined)?.hash !== this.deps.getChain()[0]?.hash) return;
      this.links.set(peerId, { chainId, genesis: null });
      const kept = getLinkedChains().map((entry) => entry.origin);
      const origins = [...kept, ...[...this.heard].filter(([id]) => !getOrigin(id)).map(([, origin]) => origin)].slice(0, MAX_LINKED_CHAINS);
      if (origins.length) this.send(peerId, { kind: "origins", origins });
      return;
    }
    // Only a chain and SWARM link up, never two other chains.
    if (IS_SWARM ? !await isForeignGenesis(genesis, chainId) : chainId !== SWARM_NETWORK.chainId) return;
    const link: Link = { chainId: chainId as string, genesis: IS_SWARM ? genesis as SwarmBlock : null };
    this.links.set(peerId, link);
    if (this.settleHeard(link)) return;
    const kept = getOrigin(link.chainId);
    const offer = kept ?? this.proposal(link.chainId);
    if (!offer || !this.fits(link, offer)) return;
    this.send(peerId, { kind: "origin", origin: offer, settled: !!kept });
    this.sendStrand(peerId, link);
  }

  private async hear(from: string, origins: unknown): Promise<void> {
    if (!Array.isArray(origins)) return;
    const news: CrossChainOrigin[] = [];
    for (const value of origins.slice(0, MAX_LINKED_CHAINS)) {
      const origin = await readOrigin(value);
      const chainId = origin && connectedChainId(origin);
      if (!origin || !chainId || getOrigin(chainId)) continue;
      const prior = this.heard.get(chainId);
      if (prior ? earlierOrigin(prior, origin) === prior : this.heard.size >= MAX_LINKED_CHAINS) continue;
      this.heard.set(chainId, origin);
      news.push(origin);
    }
    if (!news.length) return;
    // Pass on what is new, because peers on one chain are not all connected to each other.
    for (const [peerId, link] of this.links) if (peerId !== from && !this.isAcross(link)) this.send(peerId, { kind: "origins", origins: news });
    // A link to that chain may have opened before its origin reached us.
    for (const link of this.links.values()) if (this.isAcross(link)) this.settleHeard(link);
  }

  /** Keep the origin heard for a chain this device is now linked to. True when that settled it. */
  private settleHeard(link: Link): boolean {
    const heard = this.heard.get(link.chainId);
    return !!heard && this.fits(link, heard) && this.settle(heard);
  }

  private async consider(peerId: string, link: Link, message: Record<string, unknown>): Promise<void> {
    const offered = await readOrigin(message.origin);
    if (!offered || !this.fits(link, offered)) return;
    const settled = message.settled === true;
    const kept = getOrigin(link.chainId);
    if (!kept) {
      if (!settled && !isLive(offered)) return;
      const own = this.proposal(link.chainId);
      this.settle(!settled && own ? earlierOrigin(own, offered) : offered);
      return;
    }
    if (!this.fits(link, kept)) return;
    if (!settled) this.send(peerId, { kind: "origin", origin: kept, settled: true });
    this.sendStrand(peerId, link);
  }

  private async hearStrand(peerId: string, link: Link, message: Record<string, unknown>): Promise<void> {
    const origin = getOrigin(link.chainId);
    // Two devices that keep different origins have no common starting point.
    if (!origin || !this.fits(link, origin) || message.originHash !== origin.block.hash) return;
    const strand = await strandFromReport(message.strand, IS_SWARM ? origin.genesis.hash : SWARM_GENESIS_HASH);
    if (!strand || this.links.get(peerId) !== link) return;
    // With several peers on that chain, follow the one that is furthest along.
    const held = this.strands.get(link.chainId);
    if (held && held.peerId !== peerId && held.strand.blockCount >= strand.blockCount) return;
    this.strands.set(link.chainId, { peerId, strand });
    await this.weave(link.chainId);
  }

  /** Braid both chains as they stand now. One at a time per chain, so the newest is the one kept. */
  private weave(chainId: string): Promise<void> {
    return this.inTurn(`weave:${chainId}`, async () => {
      const origin = getOrigin(chainId);
      const theirs = this.strands.get(chainId)?.strand;
      if (!origin || !theirs) return;
      const ours = await strandFromReport(reportStrand(this.deps.getChain(), CHAIN_ID, origin), IS_SWARM ? SWARM_GENESIS_HASH : origin.genesis.hash);
      if (!ours || ours.strandId === theirs.strandId) return;
      keepCrossChainBraid(chainId, origin.block.hash, await weaveStrandBraid(ours, theirs));
    });
  }

  private proposal(chainId: string): CrossChainOrigin | undefined {
    const own = this.proposals.get(chainId);
    return own && isLive(own) ? own : undefined;
  }

  /**
   * Keep an origin for a chain that has none here, then tell every linked peer
   * on either side once, so they don't settle on another. False when one was
   * already kept.
   */
  private settle(origin: CrossChainOrigin): boolean {
    const chainId = connectedChainId(origin);
    this.proposals.delete(chainId);
    if (getOrigin(chainId) || !settleOrigin(origin)) return false;
    for (const [peerId, link] of this.links) {
      if (!this.isAcross(link)) this.send(peerId, { kind: "origins", origins: [origin] });
      else if (link.chainId === chainId && this.fits(link, origin)) {
        this.send(peerId, { kind: "origin", origin, settled: true });
        this.sendStrand(peerId, link);
      }
    }
    return true;
  }

  private isAcross(link: Link): boolean {
    return link.chainId !== CHAIN_ID;
  }

  /** An origin belongs to a link when it names the very chain the peer showed us, or our own when the peer is on SWARM. */
  private fits(link: Link, origin: CrossChainOrigin): boolean {
    const genesis = link.genesis ?? this.deps.getChain()[0];
    return linkedChainId(origin) === genesis?.network?.chainId && origin.genesis.hash === genesis.hash;
  }

  private sendStrand(peerId: string, link: Link): void {
    const origin = getOrigin(link.chainId);
    if (!origin || !this.fits(link, origin)) return;
    this.send(peerId, { kind: "strand", originHash: origin.block.hash, strand: reportStrand(this.deps.getChain(), CHAIN_ID, origin) });
  }

  private send(peerId: string, message: Record<string, unknown>): void {
    try { this.deps.send(peerId, { type: CROSS_CHAIN_MESSAGE, ...message }); } catch { /* the channel closed */ }
  }
}
