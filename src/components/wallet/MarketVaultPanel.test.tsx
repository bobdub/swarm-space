import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MarketVaultPanel } from "./MarketVaultPanel";

const s = vi.hoisted(() => ({ asset: "MINTME", swap: vi.fn(async (..._args: unknown[]) => ({ out: 9.8, error: null })) }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: () => ({ id: "member" }) }));
vi.mock("@/hooks/useMarketGate", () => ({ useMarketGate: () => ({ canTrade: true, reason: "" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => ({ balance: 0, refresh: () => {} }) }));
vi.mock("@/hooks/useCreatorMarketRate", () => ({ useCreatorMarketRate: () => 0 }));
vi.mock("@/hooks/useNativeAssets", async () => {
  const assets = (id: string) => [{ id, label: id, symbol: id, kind: "external", amount: 50, available: 50 }];
  const cache: Record<string, unknown> = {};
  return { useNativeAssets: () => (cache[s.asset] ??= assets(s.asset)) };
});
vi.mock("@/lib/blockchain/token", () => ({ getSwarmBalance: async () => 100 }));
vi.mock("@/lib/blockchain/deposits/customTokens", () => ({ listCustomTokens: () => [], customTokenRef: () => "", customTokenNetwork: () => "mintme" }));
vi.mock("@/lib/blockchain/marketVault", () => ({
  getMarketVaultState: async () => ({ poolBalance: 1000, knownMined: 1000 }), getVaultCreditReserve: async () => 0,
  getUnminedVaultTradeCount: async () => 0, getVaultTokenHeld: async () => 0, listVaultCreatorTokens: async () => [],
  getNativeVaultFigures: async (_id: string, coin: string) => (coin === "MINTME" ? { held: 40, community: 25, mine: 50 } : { held: 0, community: 0, mine: 0 }),
  swapNativeForSwarm: s.swap,
}));

beforeEach(() => s.swap.mockClear());

describe("Market Vault panel", () => {
  it("takes MINTME from the wallet and shows what the vault can sell", async () => {
    s.asset = "MINTME";
    render(<MarketVaultPanel />);
    expect(await screen.findByText("MINTME to trade")).toBeTruthy();
    expect(screen.getByText("Includes 25 MINTME mined for the community pool.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("MINTME to pay"), { target: { value: "1" } });
    const button = screen.getByRole("button", { name: "Swap MINTME for SWARM" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    fireEvent.click(button);
    await waitFor(() => expect(s.swap).toHaveBeenCalledWith("member", "MINTME", 1));
  });
  it("says why BTC can't be traded", async () => {
    s.asset = "BTC";
    render(<MarketVaultPanel />);
    expect((await screen.findByRole("status")).textContent).toContain("BTC can't be traded here yet");
    expect(screen.getByRole("button", { name: "Buy from vault" })).toHaveProperty("disabled", true);
  });
});
