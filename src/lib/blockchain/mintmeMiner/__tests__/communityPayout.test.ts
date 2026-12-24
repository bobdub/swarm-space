import { describe, expect, it } from "vitest";
import { nativeMintMeBalanceUnits } from "../../wallets/nativeMintmeLedger";
import { INFINITY_VAULTS, infinityVaultEvmAddress } from "../../infinity/vaults";
import { swarmIdToEvmAddress } from "../../gateway/addressMap";
import { buildCommunityPayoutTx, canAppendCommunityPayout, communityProposalId, verifyCommunityPayoutTx, type MintMeCommunityVote } from "../communityPayout";
import { communityLiquidityUnits } from "../communityLiquidity";
import { MINTME_UNIT } from "../payoutPolicy";

const vote = (voterId: string, agree: boolean, units = 25n * MINTME_UNIT): MintMeCommunityVote =>
  ({ proposalId: communityProposalId(0, units), round: 0, availableUnits: units.toString(), voterId, agree });

describe("past MintMe community rounds", () => {
  it("Infinity's MintMe vault has a fixed public address matching the native mapping", async () => {
    expect(infinityVaultEvmAddress(INFINITY_VAULTS.mintme)).toBe(await swarmIdToEvmAddress(INFINITY_VAULTS.mintme));
    expect(infinityVaultEvmAddress(INFINITY_VAULTS.mintme)).toMatch(/^0x[0-9a-f]{40}$/);
  });

  it("a recorded round still pays its members, and the rest of the vault is market liquidity", () => {
    const tx = buildCommunityPayoutTx([vote("a", true), vote("b", true)])!;
    expect(nativeMintMeBalanceUnits([tx], "a")).toBe(11_875n * MINTME_UNIT / 1000n);
    expect(canAppendCommunityPayout([tx], tx)).toBe(false);
    expect(communityLiquidityUnits(30n * MINTME_UNIT, [tx])).toBe(625n * MINTME_UNIT / 100n);
    expect(communityLiquidityUnits(30n * MINTME_UNIT, [])).toBe(30n * MINTME_UNIT);
    expect(communityLiquidityUnits(0n, [tx])).toBe(0n);
  });

  it("Infinity does not break a tie when the mesh check shows the pool is below 25", () => {
    const votes = [vote("a", true), vote("b", true), vote("c", false), vote("d", false)];
    const low = { readings: ["a", "b", "c", "d"].map((v, i) => ({ voterId: v, units: String((i < 1 ? 25n : 20n) * MINTME_UNIT) })), decision: true };
    expect(buildCommunityPayoutTx(votes, 3, low)).toBeNull();
    const high = { readings: ["a", "b", "c", "d"].map((v, i) => ({ voterId: v, units: String((i < 3 ? 25n : 20n) * MINTME_UNIT) })), decision: true };
    expect(buildCommunityPayoutTx(votes, 3, high)).not.toBeNull();
  });

  it("one member alone cannot pay, and a majority is required", () => {
    expect(buildCommunityPayoutTx([vote("a", true)])).toBeNull();
    expect(buildCommunityPayoutTx([vote("a", true), vote("b", true)], 2)).not.toBeNull();
    expect(buildCommunityPayoutTx([vote("a", true), vote("b", true), vote("c", false)], 3)).toBeNull();
  });

  it("rejects an edited payout record", () => {
    const tx = buildCommunityPayoutTx([vote("a", true), vote("b", true)])!;
    expect(verifyCommunityPayoutTx(tx)).toBe(true);
    const extra = structuredClone(tx);
    extra.meta!.recipients = [...(tx.meta!.recipients as string[]), "intruder"];
    expect(verifyCommunityPayoutTx(extra)).toBe(false);
    const bigger = structuredClone(tx);
    bigger.meta!.perPeerUnits = (BigInt(tx.meta!.perPeerUnits as string) * 2n).toString();
    expect(verifyCommunityPayoutTx(bigger)).toBe(false);
  });
});
