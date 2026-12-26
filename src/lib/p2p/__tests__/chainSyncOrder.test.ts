import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ledger = vi.hoisted(() => ({
  chain: [{ index: 0, hash: "genesis", transactions: [] as unknown[] }],
  outcome: "adopted" as "adopted" | "kept" | "invalid",
  calls: [] as string[],
}));
vi.mock("@/lib/blockchain/chain", () => ({
  getSwarmChain: () => ({
    getChain: () => ledger.chain,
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
  mesh.seenChainBlocks = new Set();
  mesh.unendorsedBlocks = new Map();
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
});
