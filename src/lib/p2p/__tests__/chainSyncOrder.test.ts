import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ledger = vi.hoisted(() => ({
  chain: [{ index: 0, hash: "genesis", transactions: [] as unknown[] }],
  outcome: "adopted" as "adopted" | "kept" | "invalid",
  calls: [] as string[],
  reads: 0,
}));
vi.mock("@/lib/blockchain/chain", () => ({
  getSwarmChain: () => ({
    getChain: () => { ledger.reads++; return ledger.chain; },
    whenReady: async () => {},
    addTransaction: () => { ledger.calls.push("pending"); },
    adoptPeerChain: async (blocks: unknown[]) => { ledger.calls.push(`validate:${blocks.length}`); return ledger.outcome; },
  }),
}));
vi.mock("@/lib/blockchain/coinMarket", () => ({
  applyMarketTransaction: async (tx: { id: string }) => { ledger.calls.push(`market:${tx.id}`); },
}));
vi.mock("@/lib/blockchain/marketSync", () => ({ rebuildMarketsFromChain: async () => 0 }));
vi.mock("@/lib/blockchain/cromo/cromoChainBridge", () => ({ braidWithPeer: () => {} }));
import { getChainMark } from "@/lib/blockchain/chainCatchup";
import { StandaloneSwarmMesh } from "../swarmMesh.standalone";

const block = (index: number, transactions: unknown[] = []) => ({ index, hash: `h${index}`, previousHash: `h${index - 1}`, transactions });
const listing = { id: "listing", type: "coin_market_list", from: "a", to: "b" };
const tip = { index: 2, hash: "h2" };

function makeMesh() {
  const mesh = Object.create(StandaloneSwarmMesh.prototype) as Record<string, unknown>;
  mesh.chainSyncPages = new Map();
  mesh.connections = new Map();
  mesh.chainSyncAsked = new Map();
  mesh.seenChainBlocks = new Set();
  mesh.unendorsedBlocks = new Set();
  mesh.refreshPoolFromChain = () => {};
  return mesh as unknown as { processChainSyncResponse(from: string, msg: unknown): Promise<void> };
}
const page = (n: number, blocks: unknown[]) => ({ chain: blocks, fromIndex: 0, totalLength: 3, page: n, pages: 2, tip });

describe("chain sync", () => {
  beforeEach(() => { ledger.calls = []; localStorage.clear(); });

  it("leaves the ledger and markets alone until every page is in", async () => {
    ledger.outcome = "adopted";
    const mesh = makeMesh();
    await mesh.processChainSyncResponse("peer", page(0, [block(0), block(1, [listing])]));
    expect(ledger.calls).toEqual([]);
    await mesh.processChainSyncResponse("peer", page(1, [block(2)]));
    expect(ledger.calls).toEqual(["validate:3", "market:listing"]);
    expect(getChainMark("peer")).toMatchObject(tip);
  });

  it.each(["invalid", "kept"] as const)("applies nothing when the chain is %s", async (outcome) => {
    ledger.outcome = outcome;
    const mesh = makeMesh();
    await mesh.processChainSyncResponse("peer", page(0, [block(0), block(1, [listing])]));
    await mesh.processChainSyncResponse("peer", page(1, [block(2)]));
    expect(ledger.calls).toEqual(["validate:3"]);
    if (outcome === "invalid") expect(getChainMark("peer")).toBeNull();
    else expect(getChainMark("peer")).toMatchObject(tip);
  });

  describe("asking a peer for its chain", () => {
    type Asker = {
      connections: Map<string, unknown>; requestChain(peer: string, full?: boolean): Promise<void>;
      handleChainSyncResponse(from: string, msg: unknown): void; getChainSyncProgress(): { have: number; total: number } | null;
    };
    const chainOf = (n: number) => Array.from({ length: n }, (_, i) => block(i));
    const part = (blocks: { index: number; hash: string }[], n: number, pages: number, totalLength = 6) =>
      ({ chain: blocks, fromIndex: blocks[0]?.index ?? 0, totalLength, page: n, pages, tip: { index: 5, hash: "h5" } });
    function asker() {
      const mesh = Object.assign(makeMesh() as unknown as Asker, { peerId: "me", chainSyncWork: new Map<string, unknown>() });
      const asks: unknown[] = [];
      const connect = (peer: string) => mesh.connections.set(peer, { open: true, send: (raw: string) => asks.push(JSON.parse(raw).since) });
      return { mesh, asks, connect };
    }
    /** Resolves once every page this peer sent has been taken in and its request closed. */
    const takenIn = (mesh: { chainSyncWork: Map<string, unknown> }, peer: string) =>
      vi.waitFor(() => expect(mesh.chainSyncWork.has(peer)).toBe(false));

    it("asks once while an answer is on its way, then only for what it missed", async () => {
      ledger.chain = chainOf(1);
      ledger.outcome = "adopted";
      const { mesh, asks, connect } = asker();
      connect("a");
      await mesh.requestChain("a");
      await mesh.requestChain("a");
      mesh.handleChainSyncResponse("a", part(chainOf(6).slice(0, 3), 0, 2));
      await takenIn(mesh, "a");
      expect(mesh.getChainSyncProgress()).toEqual({ have: 3, total: 6 });
      await mesh.requestChain("a");
      expect(asks).toEqual([null]);
      ledger.chain = chainOf(40);
      mesh.handleChainSyncResponse("a", part(chainOf(6).slice(3), 1, 2));
      await vi.waitFor(() => expect(asks).toEqual([null, { index: 19, hash: "h19" }]));
      expect(mesh.getChainSyncProgress()).toBeNull();
    });

    it("carries on from another peer when the connection drops halfway", async () => {
      ledger.chain = chainOf(1);
      ledger.outcome = "adopted";
      const { mesh, asks, connect } = asker();
      connect("a");
      await mesh.requestChain("a");
      mesh.handleChainSyncResponse("a", part(chainOf(6).slice(0, 4), 0, 2));
      await takenIn(mesh, "a");
      mesh.connections.delete("a");
      connect("b");
      await mesh.requestChain("b");
      expect(asks).toEqual([null, { index: 3, hash: "h3" }]);
      mesh.handleChainSyncResponse("b", part(chainOf(6).slice(4), 0, 1));
      await takenIn(mesh, "b");
      expect(ledger.calls).toEqual(["validate:6"]);
    });

    it("starts clean when a carried-on transfer does not hold up", async () => {
      ledger.chain = chainOf(1);
      ledger.outcome = "invalid";
      const { mesh, asks, connect } = asker();
      connect("a");
      await mesh.requestChain("a");
      mesh.handleChainSyncResponse("a", part(chainOf(6).slice(0, 4), 0, 2));
      await takenIn(mesh, "a");
      mesh.connections.delete("a");
      connect("b");
      await mesh.requestChain("b");
      mesh.handleChainSyncResponse("b", part(chainOf(6).slice(4), 0, 1));
      await takenIn(mesh, "b");
      expect(asks).toEqual([null, { index: 3, hash: "h3" }, null]);
      // The whole-chain request stays open: a new block doesn't ask on top of it.
      await mesh.requestChain("b");
      expect(asks).toHaveLength(3);
    });

    it("sends its chain once per connection however often it is asked", async () => {
      ledger.chain = chainOf(120);
      const { mesh } = asker();
      const sent: { fromIndex: number }[] = [];
      mesh.connections.set("a", { open: true, send: (raw: string) => sent.push(JSON.parse(raw)) });
      // A full send buffer holds the first answer back until the second request has been read.
      let buffered = Infinity;
      const answering = Object.assign(mesh as unknown as { handleChainSyncRequest(from: string, msg: unknown): void },
        { chainSending: new WeakSet(), pacedQueues: new Map(), peerData: new Map(), getBufferedAmount: () => buffered });
      ledger.reads = 0;
      // One at a time: Vitest hands the real module to a mocked import() made while another is under way.
      answering.handleChainSyncRequest("a", { since: null });
      await vi.waitFor(() => expect(ledger.reads).toBe(1));
      answering.handleChainSyncRequest("a", { since: null });
      await vi.waitFor(() => expect(ledger.reads).toBe(2));
      expect(sent).toEqual([]);
      buffered = 0;
      await vi.waitFor(() => expect(sent.length).toBe(3));
      answering.handleChainSyncRequest("a", { since: { index: 118, hash: "h118" } });
      await vi.waitFor(() => expect(sent.length).toBe(4));
      // Answers go out in order, so a second copy of the chain would sit before this one.
      expect(sent.map((m) => m.fromIndex)).toEqual([0, 50, 100, 119]);
    });
  });
});
