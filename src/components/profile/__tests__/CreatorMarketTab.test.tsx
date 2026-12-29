import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { CreatorToken } from "@/lib/blockchain/types";

const m = vi.hoisted(() => ({
  token: (() => new Promise<never>(() => {})) as () => Promise<unknown>,
}));
vi.mock("@/lib/blockchain/storage", () => ({ getProfileToken: () => m.token() }));
// Catching up with other devices can take long on a big ledger: here it never ends.
vi.mock("@/lib/blockchain/creatorVaultLedger", () => ({ reconcileCreatorVault: () => new Promise<void>(() => {}) }));
vi.mock("@/lib/blockchain/token", () => ({ getSwarmBalance: async () => { throw new Error("ledger not ready"); } }));
vi.mock("@/lib/blockchain/profileTokenBalance", () => ({ getProfileTokenHolding: async () => null }));
vi.mock("@/lib/blockchain/creatorVault", () => ({
  buyCreatorTokens: vi.fn(), closeCreatorMarket: vi.fn(), sellCreatorTokens: vi.fn(), withdrawCreatorEarnings: vi.fn(),
  getCreatorVault: async () => null,
  ladderState: () => ({ active: 0, ratio: 0, tiers: [] }),
  priceAtSupply: () => 1,
  quoteBuy: () => ({ cost: 0, perToken: 0 }),
  quoteSell: () => ({ proceeds: 0, capped: false, source: "none", tier: 0 }),
}));
vi.mock("@/lib/blockchain/creatorMarketAssets", () => ({
  listPayAssets: async () => [], listReceiveAssets: async () => [], payWith: vi.fn(), receiveIn: vi.fn(), quotePay: vi.fn(), quoteReceive: vi.fn(),
}));
vi.mock("@/components/profile/CreatorAirdrop", () => ({ CreatorAirdrop: () => null }));
vi.mock("@/components/profile/CreatorBounties", () => ({ CreatorBounties: () => null }));

const { CreatorMarketTab } = await import("../CreatorMarketTab");

const token = { tokenId: "tok-1", userId: "aabbccddeeff0011", name: "Vex Coin", ticker: "VEX", supply: 400, maxSupply: 1000 } as CreatorToken;
const show = () => render(<CreatorMarketTab profileUserId={token.userId} isOwnProfile viewerId={token.userId} />);

describe("the Creator Market tab", () => {
  it("does not say there is no token while it is still reading", () => {
    show();
    expect(screen.getByRole("status")).toHaveTextContent("Loading market");
    expect(screen.queryByText("No Creator Token deployed")).toBeNull();
  });

  it("shows a deployed token even when the rest is slow or fails", async () => {
    m.token = async () => token;
    show();
    expect(await screen.findByText("Vex Coin")).toBeInTheDocument();
    expect(screen.queryByText("No Creator Token deployed")).toBeNull();
  });

  it("says so once it knows no token was deployed", async () => {
    m.token = async () => null;
    show();
    expect(await screen.findByText("No Creator Token deployed")).toBeInTheDocument();
  });
});
