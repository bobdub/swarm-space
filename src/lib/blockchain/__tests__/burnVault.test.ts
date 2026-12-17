import { describe, it, expect, vi, beforeEach } from "vitest";

const stores = new Map<string, Map<string, unknown>>();
const s = (n: string) => {
  if (!stores.has(n)) stores.set(n, new Map());
  return stores.get(n)!;
};

vi.mock("@/lib/store", () => ({
  put: async (n: string, v: { peerId?: string; coinId?: string }) => {
    s(n).set((v.peerId ?? v.coinId) as string, v);
  },
  get: async (n: string, k: string) => s(n).get(k),
  getAll: async (n: string) => Array.from(s(n).values()),
  remove: async (n: string, k: string) => { s(n).delete(k); },
  getChunk: async () => null,
}));

vi.mock("@/lib/auth", () => ({ getCurrentUser: () => ({ id: "user-1" }) }));

const txs: Array<Record<string, unknown>> = [];
vi.mock("../chain", () => ({
  getSwarmChain: () => ({
    addTransaction: (tx: Record<string, unknown>) => { txs.push(tx); },
    whenReady: async () => {},
    getPendingTransactions: () => [],
    getChain: () => [],
    getBalance: () => 0,
  }),
}));

const deleted: string[] = [];
vi.mock("@/lib/p2p/swarmMesh.standalone", () => ({
  getSwarmMeshStandalone: () => ({ deleteFile: async (id: string) => { deleted.push(id); return true; } }),
}));

import { enrollVaultEntry, engraveFileOntoCoin, getVault } from "../syncVault";
import { supportVaultFile } from "../mediaCoinWrapSweep";
import { burnVaultContent } from "../burnVault";
import { BURN_VAULT_ADDRESS, _resetBurnVaultForTest, isContentBurned, listBurnedContent } from "../burnVaultStore";
import { createMeshTorrentAdapter } from "@/lib/p2p/meshTorrentAdapter";
import type { SwarmCoin } from "../types";

function minedCoin(id: string): SwarmCoin {
  return {
    coinId: id, weight: 0, maxWeight: 100, wrappedTokens: [],
    ownerId: "user-1", status: "wallet", minedAt: new Date().toISOString(),
  };
}
const coin = (id: string) => s("swarmCoins").get(id) as SwarmCoin;
const burnTransfers = () => txs.filter((t) => (t.meta as { reason?: string })?.reason === "burn_vault");

beforeEach(() => {
  stores.clear();
  txs.length = 0;
  deleted.length = 0;
  _resetBurnVaultForTest();
});

describe("Burn Vault", () => {
  it("burning a file that was only held moves no coin and records no transfer", async () => {
    s("swarmCoins").set("mined-1", minedCoin("mined-1"));
    await enrollVaultEntry("peer-a", { contentHash: "h1", ref: "h1", name: "old.png", size: 100, ownerPeerId: "peer-a" });

    const r = await burnVaultContent("peer-a", "h1");

    expect(r.burnedCoinId).toBeUndefined();
    expect(txs).toHaveLength(0);
    expect(coin("mined-1").status).toBe("wallet");
    expect(await getVault("peer-a")).toBeFalsy();
    expect(deleted).toEqual(["h1"]);
    expect(listBurnedContent().map((b) => b.contentHash)).toEqual(["h1"]);
  });

  it("a burned file is not taken back into a vault and is refused when a peer announces it", async () => {
    await enrollVaultEntry("peer-a", { contentHash: "h1", ref: "h1", size: 100 });
    await burnVaultContent("peer-a", "h1");

    expect(await enrollVaultEntry("peer-a", { contentHash: "h1", ref: "h1", size: 100 })).toBe("skipped");
    expect(await getVault("peer-a")).toBeFalsy();

    const adapter = createMeshTorrentAdapter({} as never, "me");
    expect(adapter.isContentRefused?.("h1")).toBe(true);
    expect(adapter.isContentRefused?.("other")).toBe(false);
  });

  it("a file alone on its coin sends that coin to the Burn Vault, locked, with one transfer", async () => {
    s("swarmCoins").set("mined-1", minedCoin("mined-1"));
    await enrollVaultEntry("peer-a", { contentHash: "h1", ref: "h1", size: 100 });
    await engraveFileOntoCoin("peer-a", { contentHash: "h1", walletCoinId: "mined-1", size: 100, ref: "h1" });

    const r = await burnVaultContent("peer-a", "h1");

    expect(r.burnedCoinId).toBe("mined-1");
    expect(coin("mined-1")).toMatchObject({ ownerId: BURN_VAULT_ADDRESS, vaultAddress: BURN_VAULT_ADDRESS, status: "vaulted", locked: true });
    expect(burnTransfers()).toHaveLength(1);
    expect(burnTransfers()[0]).toMatchObject({ type: "coin_transfer", to: BURN_VAULT_ADDRESS, amount: 1 });
    expect(txs.some((t) => t.type === "token_burn")).toBe(false);
    expect(listBurnedContent()[0].coinId).toBe("mined-1");
  });

  it("a coin that still carries another file stays where it is", async () => {
    s("swarmCoins").set("mined-1", minedCoin("mined-1"));
    for (const h of ["h1", "h2"]) {
      await enrollVaultEntry("peer-a", { contentHash: h, ref: h, size: 100 });
      await engraveFileOntoCoin("peer-a", { contentHash: h, walletCoinId: "mined-1", size: 100, ref: h });
    }

    const r = await burnVaultContent("peer-a", "h1");

    expect(r.keptCoinId).toBe("mined-1");
    expect(r.burnedCoinId).toBeUndefined();
    expect(coin("mined-1").status).toBe("wallet");
    expect(burnTransfers()).toHaveLength(0);
    expect(Object.keys((await getVault("peer-a"))!.index)).toEqual(["h2"]);
  });

  it("refuses a file engraved into one of the user's content coins and changes nothing", async () => {
    await enrollVaultEntry("peer-a", { contentHash: "h1", ref: "h1", size: 100 });
    s("manifests").set("h1", { fileId: "h1", _coinId: "content-coin" });

    await expect(burnVaultContent("peer-a", "h1")).rejects.toThrow(/content coins/);

    expect(isContentBurned("h1")).toBe(false);
    expect((await getVault("peer-a"))!.files).toHaveLength(1);
    expect(deleted).toHaveLength(0);
  });
});

describe("Supporting a held peer file", () => {
  it("with no free coin it stops, and the file stays held without being queued", async () => {
    await enrollVaultEntry("peer-a", { contentHash: "h1", ref: "h1", size: 100, ownerPeerId: "peer-a" });

    await expect(supportVaultFile("peer-a", "h1")).rejects.toThrow(/Holding this file stays free/);

    const file = (await getVault("peer-a"))!.files[0];
    expect(file.supportedByUser).toBeFalsy();
    expect(txs).toHaveLength(0);
  });

  it("with a free coin it engraves the file on exactly that one coin", async () => {
    s("swarmCoins").set("mined-1", minedCoin("mined-1"));
    s("swarmCoins").set("mined-2", minedCoin("mined-2"));
    await enrollVaultEntry("peer-a", { contentHash: "h1", ref: "h1", size: 100, ownerPeerId: "peer-a" });
    await enrollVaultEntry("peer-a", { contentHash: "h2", ref: "h2", size: 100, ownerPeerId: "peer-a" });

    const r = await supportVaultFile("peer-a", "h1");

    expect(r.coinId).toBeTruthy();
    const v = (await getVault("peer-a"))!;
    expect(Object.keys(v.index)).toEqual(["h1"]);
    expect(v.files.map((f) => f.contentHash)).toEqual(["h2"]);
    const used = ["mined-1", "mined-2"].filter((id) => coin(id).status === "vaulted");
    expect(used).toHaveLength(1);
  });
});
