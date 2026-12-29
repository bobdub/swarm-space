import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { CreatorToken } from "@/lib/blockchain/types";

const m = vi.hoisted(() => ({
  due: 0,
  credits: 0,
  token: (() => new Promise<never>(() => {})) as () => Promise<unknown>,
}));
vi.mock("@/lib/blockchain/storage", () => ({ getProfileToken: () => m.token() }));
// Catching up with other devices can take long on a big ledger: here it never ends.
vi.mock("@/lib/blockchain/creatorVaultLedger", () => ({
  reconcileCreatorVault: () => new Promise<void>(() => {}), openingDueOf: async () => m.due, creditsDueOf: async () => m.credits, payOpeningDue: vi.fn(),
}));
vi.mock("@/lib/blockchain/token", () => ({ getSwarmBalance: async () => { throw new Error("ledger not ready"); } }));
vi.mock("@/lib/blockchain/profileTokenBalance", () => ({ getProfileTokenHolding: async () => null }));
vi.mock("@/lib/blockchain/creatorVault", () => ({
  buyCreatorTokens: vi.fn(), closeCreatorMarket: vi.fn(), sellCreatorTokens: vi.fn(), withdrawCreatorEarnings: vi.fn(),
  getCreatorVault: async () => null,
  ladderState: () => ({ active: 0, ratio: 0, tiers: [] }),
  vaultPrice: () => 1,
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

  it("offers the creator, and nobody else, to pay in an opening price the vault never got", async () => {
    m.token = async () => token;
    m.due = 100;
    const { unmount } = show();
    expect(await screen.findByTestId("creator-opening-due")).toHaveTextContent("100 SWARM of this token's deployment never reached the vault");
    expect(screen.getByRole("button", { name: /100 SWARM to complete it/ })).toBeDisabled();
    unmount();
    render(<CreatorMarketTab profileUserId={token.userId} isOwnProfile={false} viewerId="ffffffffffffffff" />);
    expect(await screen.findByTestId("creator-opening-due")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /to complete it|Pay in the missing/ })).toBeNull();
    m.due = 0;
  });

  it("tells the creator of a token deployed with Credits that the market is open and nothing more is due", async () => {
    m.token = async () => token;
    m.credits = 100;
    show();
    const note = await screen.findByTestId("creator-credits-liquidity");
    expect(note).toHaveTextContent("100 SWARM of its liquidity is held in Credits");
    expect(note).toHaveTextContent("There is nothing more to pay");
    expect(screen.queryByTestId("creator-opening-due")).toBeNull();
    expect(screen.queryByRole("button", { name: /to complete it|Pay in the missing/ })).toBeNull();
    m.credits = 0;
  });

  it("says so once it knows no token was deployed", async () => {
    m.token = async () => null;
    show();
    expect(await screen.findByText("No Creator Token deployed")).toBeInTheDocument();
  });
});
