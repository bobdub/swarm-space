import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), getCurrentUser: () => ({ id: "me" }) }));
import { handleMeshCreditTransfer } from "../CreditEventListener";
import { getCreditBalanceRecord } from "@/lib/credits";
import { get } from "@/lib/store";
import type { CreditTransaction } from "@/types";

const transfer = (id: string, amount: unknown) =>
  ({ id, fromUserId: "alice", toUserId: "me", amount, type: "tip", createdAt: new Date().toISOString() }) as CreditTransaction;

describe("incoming Credits", () => {
  it.each([["zero", 0], ["negative", -5], ["NaN", NaN], ["infinite", Infinity], ["text", "5"], ["missing", undefined]])(
    "refuses a %s amount without storing it", async (id, amount) => {
      const before = (await getCreditBalanceRecord("me")).balance;
      await handleMeshCreditTransfer(transfer(id, amount));
      expect((await getCreditBalanceRecord("me")).balance).toBe(before);
      expect(await get("creditTransactions", id)).toBeUndefined();
    });

  it("credits a good amount once", async () => {
    const before = (await getCreditBalanceRecord("me")).balance;
    await handleMeshCreditTransfer(transfer("good", 5));
    await handleMeshCreditTransfer(transfer("good", 5));
    expect((await getCreditBalanceRecord("me")).balance).toBe(before + 5);
  });
});
