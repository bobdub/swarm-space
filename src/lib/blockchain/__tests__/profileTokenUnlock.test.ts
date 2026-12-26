import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ credits: 0, held: 0, rows: new Map<string, unknown>(), token: { tokenId: "t", userId: "bob", ticker: "BOB", supply: 4000, maxSupply: 10_000 } }));
vi.mock("../../credits", () => ({ getCreditBalance: async () => state.credits }));
vi.mock("../../store", () => ({
  get: async (_s: string, k: string) => structuredClone(state.rows.get(k)),
  put: async (_s: string, v: { tokenId: string }) => { state.rows.set(v.tokenId, structuredClone(v)); },
}));
vi.mock("../storage", () => ({
  getProfileToken: async () => structuredClone(state.token),
  saveProfileToken: async (token: typeof state.token) => { state.token = structuredClone(token); },
}));
vi.mock("../profileTokenBalance", () => ({ addProfileTokens: async ({ amount }: { amount: number }) => { state.held += amount; } }));

import { checkAndUnlockTokenSupply, recordTokenDeploymentCredits } from "../profileTokenUnlock";

const check = async (credits: number) => { state.credits = credits; await checkAndUnlockTokenSupply("bob"); };

beforeEach(async () => {
  Object.assign(state, { credits: 100, held: 0, token: { ...state.token, supply: 4000 } });
  state.rows.clear();
  await recordTokenDeploymentCredits("bob", "t");
  await check(100);
});

describe("unlocking supply for credits earned", () => {
  it("gives a token for every 10 credits, once however often it looks", async () => {
    for (let i = 0; i < 5; i++) await check(150);
    expect([state.held, state.token.supply]).toEqual([5, 4005]);
    await check(158);
    await check(160);
    expect(state.held).toBe(6);
  });

  it("carries part of a token over", async () => {
    for (const credits of [119, 121]) await check(credits);
    expect(state.held).toBe(2);
  });

  it("does not unlock again for credits spent and earned back", async () => {
    for (const credits of [150, 110, 150]) await check(credits);
    expect(state.held).toBe(5);
  });

  it("unlocks once when several parts of the page look together", async () => {
    state.credits = 150;
    await Promise.all([1, 2, 3].map(() => checkAndUnlockTokenSupply("bob")));
    expect(state.held).toBe(5);
  });

  it("goes on from the last unlock of the older version, and takes nothing back", async () => {
    state.rows.set("t", { ...(state.rows.get("t") as object), unlockBaseline: 100, lastCheckedCredits: 200 });
    state.token.supply = 9000;
    await check(200);
    expect([state.held, state.token.supply]).toEqual([0, 9000]);
    await check(210);
    expect([state.held, state.token.supply]).toEqual([1, 9001]);
  });
});
