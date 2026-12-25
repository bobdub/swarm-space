import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const stored = vi.hoisted(() => ({ state: null as unknown }));
vi.mock("../storage", () => ({ getChainState: async () => stored.state, saveChainState: async () => {}, saveBlock: async () => {} }));
vi.mock("../chainHealthBridge", () => ({ recordBlockAccepted: () => {}, bootstrapChainBridge: () => {}, resolveFork: () => "accept" }));
import { arrayBufferToBase64, computeUserId } from "@/lib/crypto";
import type { SwarmTransaction } from "../types";

/** The official genesis. If this ever changes, every member's chain is orphaned. */
const SWARM_GENESIS = "cc1e0d68b02921c4e4486d7c978234c9784cb52597df9f0b6c77d9394ab115eb";

/** Load the ledger as a build for `settings` would run it. */
async function build(settings: Record<string, string>) {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv("VITE_CHAIN_ID", "");
  for (const [key, value] of Object.entries(settings)) vi.stubEnv(key, value);
  const [{ SwarmChain }, tips, network] = await Promise.all([
    import("../chain"), import("../wallets/tipSignature"), import("../network"),
  ]);
  const chain = new SwarmChain();
  await chain.whenReady();
  return { chain, tips, network };
}
const entry = (chainId?: string): SwarmTransaction => ({
  id: `t-${chainId}`, type: "nft_mint", from: "a", to: "b", amount: 0, timestamp: "2026-12-25T00:00:00.000Z",
  signature: "", publicKey: "a", nonce: 1, fee: 0, chainId,
});

describe("separate chains", () => {
  beforeEach(() => { stored.state = null; localStorage.clear(); });
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

  it("keeps SWARM's genesis and storage names exactly as they were", async () => {
    const { chain, network } = await build({ VITE_CHAIN_ID: "SWARM" });
    expect(chain.getChain()[0].hash).toBe(SWARM_GENESIS);
    expect(chain.getChain()[0].network).toBeUndefined();
    expect(network.APP_DB_NAME).toBe("imagination-db");
    expect(network.networkScoped("chain-block")).toBe("chain-block");
  });

  it("gives every other chain its own genesis and storage names", async () => {
    const dev = await build({});
    const hashes = [SWARM_GENESIS, dev.chain.getChain()[0].hash];
    expect(dev.chain.getChain()[0].network).toEqual({ chainId: "DEV", name: "Dev-Space", ticker: "DEV" });
    expect(dev.network.APP_DB_NAME).toBe("imagination-db@DEV");
    expect(dev.network.networkScoped("chain-block")).toBe("chain-block@DEV");
    hashes.push((await build({ VITE_CHAIN_ID: "ACME" })).chain.getChain()[0].hash);
    hashes.push((await build({ VITE_CHAIN_ID: "ACME", VITE_CHAIN_SALT: "2" })).chain.getChain()[0].hash);
    expect(new Set(hashes).size).toBe(4);
  });

  it("refuses the other chain's history and entries, both ways", async () => {
    const swarm = await build({ VITE_CHAIN_ID: "SWARM" });
    const dev = await build({});
    expect(await swarm.chain.adoptPeerChain(dev.chain.getChain())).toBe("invalid");
    expect(await dev.chain.adoptPeerChain(swarm.chain.getChain())).toBe("invalid");

    expect(() => swarm.chain.addTransaction(entry("DEV"))).toThrow(/another chain/);
    expect(() => dev.chain.addTransaction(entry("SWARM"))).toThrow(/another chain/);
    for (const chainId of [undefined, "nft-1766-abc"]) {
      swarm.chain.addTransaction(entry(chainId));
      dev.chain.addTransaction(entry(chainId));
    }
    expect(swarm.chain.getPendingTransactions()).toHaveLength(2);
    expect(dev.chain.getPendingTransactions()).toHaveLength(2);
  });

  it("binds an untagged signature to the chain it was signed on", async () => {
    const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey("spki", keys.publicKey));
    const privateKey = arrayBufferToBase64(await crypto.subtle.exportKey("pkcs8", keys.privateKey));
    const swarm = await build({ VITE_CHAIN_ID: "SWARM" });
    const dev = await build({});
    const signed = await dev.tips.signWalletTip({ ...entry(), from: await computeUserId(publicKey), publicKey }, privateKey);
    expect(await dev.tips.verifyLedgerSignature(signed)).toBe(true);
    expect(await swarm.tips.verifyLedgerSignature(signed)).toBe(false);
  });

  it("starts afresh when a test chain's genesis settings change, but never resets SWARM", async () => {
    const dev = await build({});
    const old = [...dev.chain.getChain(), { ...dev.chain.getChain()[0], index: 1 }];
    stored.state = { chain: old, storedLength: 2, pendingTransactions: [], difficulty: 4, miningReward: 50 };
    expect((await build({})).chain.getChain()).toHaveLength(2);
    expect((await build({ VITE_CHAIN_SALT: "new" })).chain.getChain()).toHaveLength(1);
    expect((await build({ VITE_CHAIN_ID: "SWARM" })).chain.getChain()).toHaveLength(2);
  });
});
