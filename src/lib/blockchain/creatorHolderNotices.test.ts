import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SwarmTransaction } from "./types";

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@/lib/store", () => ({
  get: async (table: string, id: string) => store.get(`${table}:${id}`),
  put: async (table: string, value: { id: string }) => { store.set(`${table}:${value.id}`, value); },
}));

const { firstPurchases, holderNoticeId, notifyNewHolders } = await import("./creatorHolderNotices");

const creator = "aabbccddeeff0011";
const ada = "1111222233334444";
const bo = "5555666677778888";
const token = { tokenId: "tok-1", ticker: "VEX" };
const entry = (id: string, type: SwarmTransaction["type"], from: string, at: number, meta: Record<string, unknown>, to = from): SwarmTransaction =>
  ({ id, type, from, to, amount: 1, fee: 0, nonce: at, publicKey: "", signature: "", timestamp: new Date(at).toISOString(), meta });
const buy = (id: string, from: string, at: number, tokens = 10, extra: Record<string, unknown> = {}) =>
  entry(id, "creator_token_buy", from, at, { tokenId: token.tokenId, tokens, ...extra });
const notices = () => [...store.keys()].filter((k) => k.startsWith("notifications:"));

describe("bell notifications for a market's new holders", () => {
  beforeEach(() => { store.clear(); localStorage.clear(); });

  it("names a member's first purchase only, and never the creator's own", () => {
    const ledger = [
      buy("c1", creator, 1), buy("a1", ada, 2), buy("a2", ada, 3), buy("b1", bo, 4),
      buy("other", bo, 5, 10, { tokenId: "tok-2" }), buy("top", "9999000011112222", 6, 0, { liquidityTopUp: true }),
    ];
    expect(firstPurchases(ledger, token.tokenId, creator).map((tx) => tx.id)).toEqual(["a1", "b1"]);
  });

  it("does not call somebody new who was already given the token", () => {
    const given = entry("gift", "custom_token_transfer", creator, 1, { currency: `CREATOR:${token.tokenId}` }, ada);
    expect(firstPurchases([given, buy("a1", ada, 2)], token.tokenId, creator)).toEqual([]);
  });

  it("adds one inbox entry per new holder, linked to the creator's market", async () => {
    store.set(`users:${ada}`, { displayName: "Ada" });
    const ledger = [buy("a1", ada, 2000, 12.5), buy("a2", ada, 3000)];
    expect(await notifyNewHolders(ledger, creator, token, 1000)).toBe(1);
    expect(await notifyNewHolders(ledger, creator, token, 1000)).toBe(0);
    expect(notices()).toEqual([`notifications:${holderNoticeId("a1")}`]);
    expect(store.get(`notifications:${holderNoticeId("a1")}`)).toMatchObject({
      userId: creator, type: "wallet_deposit", triggeredBy: ada, title: "New VEX holder",
      content: "Ada bought 12.5 VEX in your market", link: "/profile?tab=market", read: false,
    });
  });

  it("stays quiet about holders from before notices began", async () => {
    expect(await notifyNewHolders([buy("a1", ada, 500)], creator, token, 1000)).toBe(0);
    // The first run set the mark: a later purchase is news, the old one still is not.
    expect(await notifyNewHolders([buy("a1", ada, 500), buy("b1", bo, 1500)], creator, token, 9000)).toBe(1);
    expect(notices()).toEqual([`notifications:${holderNoticeId("b1")}`]);
  });
});
