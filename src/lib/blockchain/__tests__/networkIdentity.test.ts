import { describe, expect, it } from "vitest";
import { isNetworkId, resolveNetwork, SWARM_NETWORK } from "../networkIdentity";

describe("resolveNetwork", () => {
  it("is Dev-Space with no settings", () => {
    expect(resolveNetwork({}, "localhost")).toMatchObject({ chainId: "DEV", name: "Dev-Space", ticker: "DEV" });
  });

  it("is always SWARM on the official address, even if the build says otherwise", () => {
    expect(resolveNetwork({}, "swarm-space.lovable.app")).toBe(SWARM_NETWORK);
    expect(resolveNetwork({ VITE_CHAIN_ID: "OTHER" }, "swarm-space.lovable.app")).toBe(SWARM_NETWORK);
    expect(resolveNetwork({}, "preview--swarm-space.lovable.app").chainId).toBe("DEV");
  });

  it("does not let settings alter SWARM", () => {
    expect(resolveNetwork({ VITE_CHAIN_ID: "SWARM", VITE_CHAIN_TICKER: "X1", VITE_CHAIN_SALT: "s" })).toBe(SWARM_NETWORK);
  });

  it("takes a clone's own names and genesis", () => {
    expect(resolveNetwork({ VITE_CHAIN_ID: "ACME", VITE_CHAIN_NAME: "Acme", VITE_CHAIN_TICKER: "ACM", VITE_CHAIN_GENESIS_TIMESTAMP: "2026-12-25", VITE_CHAIN_SALT: "s" }))
      .toEqual({ chainId: "ACME", name: "Acme", ticker: "ACM", genesisTimestamp: "2026-12-25T00:00:00.000Z", salt: "s" });
  });

  it.each([
    { VITE_CHAIN_ID: "swarm" }, { VITE_CHAIN_ID: "nft-1-a" }, { VITE_CHAIN_ID: "ACME", VITE_CHAIN_TICKER: "SWARM" },
    { VITE_CHAIN_TICKER: "ETH" }, { VITE_CHAIN_GENESIS_TIMESTAMP: "soon" },
  ])("refuses unusable settings %j", (settings) => expect(() => resolveNetwork(settings)).toThrow());

  it("tells chain ids from coin ids", () => {
    expect(["SWARM", "DEV", "ACME-2"].every(isNetworkId)).toBe(true);
    expect(["nft-1766-abc", "", undefined, null, 5].some(isNetworkId)).toBe(false);
  });
});
