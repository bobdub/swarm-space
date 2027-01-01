import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settle } from "@/test/settle";
import type { SwarmTransaction } from "../types";

const ME = "aabbccddeeff0011";
const tip = (id: string): SwarmTransaction => ({ id, type: "wallet_tip", from: "1111222233334444", to: ME, amount: 5, fee: 0, nonce: 1,
  publicKey: "", signature: "", timestamp: new Date().toISOString(), meta: { assetId: "chain:SWARM", ticker: "SWARM", intent: "tip" } });

const state = vi.hoisted(() => ({ ledger: [] as SwarmTransaction[], checked: [] as string[], sent: [] as string[], reads: [] as string[],
  store: new Map<string, unknown>(), hear: (_peer: string, _tx: unknown): void => {} }));
vi.mock("@/lib/store", () => ({
  get: async (table: string, id: string) => { if (table === "notifications") state.reads.push(id); return state.store.get(`${table}:${id}`); },
  put: async (table: string, value: { id: string }) => { state.store.set(`${table}:${value.id}`, value); },
  getAll: async () => [],
}));
vi.mock("@/lib/auth", async (original) => ({ ...await original<object>(), getCurrentUser: () => ({ id: ME }) }));
vi.mock("../storage", async (original) => ({ ...await original<object>(), getProfileToken: async () => null }));
vi.mock("./tipSignature", () => ({ signWalletTip: vi.fn(), verifyWalletTip: async (tx: SwarmTransaction) => { state.checked.push(tx.id); return true; } }));
vi.mock("../chain", () => ({ getSwarmChain: () => ({
  whenReady: async () => {},
  getChain: () => [{ hash: "h1", transactions: state.ledger }],
  getPendingTransactions: () => [],
  hasTransaction: (id: string) => state.ledger.some((tx) => tx.id === id),
  acceptWalletTip: async (tx: SwarmTransaction) => { if (!state.ledger.some((t) => t.id === tx.id)) state.ledger.push(tx); return true; },
}) }));
vi.mock("@/lib/p2p/swarmMesh.standalone", () => ({ getSwarmMeshStandalone: () => ({
  broadcast: (_channel: string, tx: SwarmTransaction) => { state.sent.push(tx.id); },
  onMessage: (_channel: string, handler: typeof state.hear) => { state.hear = handler; return () => {}; },
}) }));

// Loaded here because `settle` cannot see the lazy imports of the code under test.
await import("@/lib/p2p/swarmMesh.standalone");
await import("../storage");
const { startWalletTipSync } = await import("./walletTips");

describe("tips that every peer sends again twice a minute", () => {
  let stop = () => {};
  let news = 0;
  const count = () => { news++; };
  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem(`swarm-tip-notices-since:${ME}`, "0");
    Object.assign(state, { ledger: Array.from({ length: 40 }, (_, i) => tip(`t${i}`)), checked: [], sent: [], reads: [] });
    state.store.clear();
    window.addEventListener("blockchain-transaction", count);
    stop = startWalletTipSync();
    await vi.waitFor(() => expect(state.sent).toHaveLength(40));
    await vi.waitFor(() => expect(state.store.size).toBe(40));
    await settle();
    news = 0;
  });
  afterEach(() => { stop(); window.removeEventListener("blockchain-transaction", count); });

  it("looks each tip up in the inbox once when it opens, and doesn't hear its own sending", () => {
    expect([...state.reads].sort()).toEqual(state.ledger.map((tx) => `wallet-tip:${tx.id}`).sort());
    expect(state.checked).toEqual([]);
  });

  it("passes over the ones on the ledger already: no signature, inbox or screen is touched", async () => {
    state.reads = [];
    for (const peer of ["p1", "p2", "p3"]) for (const tx of state.ledger) state.hear(peer, structuredClone(tx));
    await settle();
    expect(state.checked).toEqual([]);
    expect(state.reads).toEqual([]);
    expect(news).toBe(0);
  });

  it("still takes a new tip and puts it in the inbox once, however many peers bring it", async () => {
    state.reads = [];
    for (const peer of ["p1", "p2", "p3"]) state.hear(peer, tip("new"));
    await vi.waitFor(() => expect(state.store.get("notifications:wallet-tip:new")).toMatchObject({ title: "+5 SWARM", read: false }));
    await settle();
    expect(state.reads).toEqual(["wallet-tip:new"]);
    expect(news).toBeGreaterThan(0);
  });
});
