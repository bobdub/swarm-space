import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../storage", () => ({ getChainState: async () => null, saveChainState: async () => {}, saveBlock: async () => {} }));
const clock = vi.hoisted(() => ({ now: Date.parse("2027-02-01T12:00:00Z") }));
vi.mock("@/lib/time/networkClock", () => ({ networkNow: () => clock.now }));
const session = vi.hoisted(() => ({ user: null as { id: string; publicKey: string } | null, privateKey: null as string | null }));
vi.mock("../../auth", () => ({ getCurrentUser: () => session.user, getCachedPrivateKey: async () => session.privateKey }));

const { SWARM_CONFIG } = await import("../types");
SWARM_CONFIG.difficulty = 1;
const { SwarmChain } = await import("../chain");
const { calculateMerkleRoot } = await import("../crypto");
const { genIdentityKeyPair, computeUserId } = await import("@/lib/crypto");
const { signWalletTip, ledgerSigner } = await import("../wallets/tipSignature");
const { headerFor, signerFromKeys } = await import("../blockHeader");
const { blockRequiresProof, ENTRY_PROOF_CUTOFF_MS, movesTokenOnly } = await import("../issuance");
const { isProvenEntry, requiredSigner } = await import("../ledgerRules");
const { recordEntry, signOwnPendingEntries } = await import("../memberSignature");
const { tokenCurrency } = await import("../deposits/tokenNetworks");
const { unsignedEntryIds } = await import("../unsignedEntries");
type Chain = InstanceType<typeof SwarmChain>;
type Block = ReturnType<Chain["getChain"]>[number];
type Tx = Block["transactions"][number];
type Member = Awaited<ReturnType<typeof newMember>>;

const before = new Date(ENTRY_PROOF_CUTOFF_MS - 60_000).toISOString();
const after = (beats: number) => new Date(clock.now - 600_000 + beats * 30_000).toISOString();

async function newMember() {
  const keys = await genIdentityKeyPair();
  const userId = await computeUserId(keys.publicKey);
  return { ...keys, userId, signer: signerFromKeys(userId, keys.publicKey, keys.privateKey) };
}

let seq = 0;
const entry = (fields: Partial<Tx>): Tx => ({
  id: `t-${++seq}`, type: "token_transfer", from: "system", to: "swarm-network", amount: 0, fee: 0, nonce: seq,
  publicKey: "", signature: "", timestamp: new Date(clock.now).toISOString(), ...fields,
} as Tx);
const signed = (by: Member, fields: Partial<Tx>) => signWalletTip(entry({ from: by.userId, publicKey: by.publicKey, ...fields }), by.privateKey);
const rewards = (to: string) => [
  entry({ type: "mining_reward", to, amount: 47.5 }),
  entry({ type: "mining_reward", to: "community-pool", amount: 2.5 }),
];

async function forge(chain: Chain, transactions: Tx[], timestamp: string, miner: Member): Promise<Block> {
  const prev = chain.getLatestBlock();
  const all = [...transactions, ...rewards(miner.userId)];
  const block = {
    index: prev.index + 1, timestamp, transactions: all, previousHash: prev.hash, hash: "", nonce: 0,
    difficulty: SWARM_CONFIG.difficulty, miner: miner.userId, merkleRoot: await calculateMerkleRoot(all),
    ...headerFor(prev, Date.parse(timestamp), miner.signer),
  };
  const mined = await (chain as unknown as { mineBlock(b: unknown): Promise<Block> }).mineBlock(block);
  return { ...mined, producerSignature: await miner.signer.sign(mined.hash) };
}

let member: Member, other: Member, miner: Member, chain: Chain;
const DREAMS = tokenCurrency(`0x${"ab".repeat(20)}`);

beforeEach(async () => {
  localStorage.clear();
  session.user = null; session.privateKey = null;
  [member, other, miner] = await Promise.all([newMember(), newMember(), newMember()]);
  chain = new SwarmChain();
  await chain.whenReady();
  // Before the cutoff, blocks carry what the live chain carries today.
  const history = await forge(chain, [
    entry({ type: "credit_sync", from: member.userId, amount: 5, signature: "pending" }),
    entry({ type: "achievement_wrap", from: member.userId, amount: 1, signature: "pending" }),
    entry({ type: "nft_mint", from: member.userId }), entry({ type: "nft_mint" }),
    entry({ type: "nft_transfer", from: member.userId, signature: "pending" }),
    entry({ type: "coin_transfer", from: member.userId, to: "vault:content", amount: 0 }),
    entry({ type: "profile_token_deploy", from: member.userId, to: member.userId, tokenId: "tok" }),
    entry({ type: "token_burn", from: member.userId, to: "0x0" }),
    entry({ type: "custom_token_transfer", from: member.userId, to: "community-pool", amount: 3, meta: { currency: "CREDITS" } }),
    entry({ type: "credit_lock", from: "community-pool", to: "old-escrow", amount: 100 }),
    entry({ type: "coin_deploy", from: member.userId, signature: "pending" }),
    entry({ type: "cross_chain_swap", from: member.userId, signature: "pending" }),
    entry({ type: "coin_transfer", from: "old-escrow", to: member.userId, amount: 10 }),
    // A pub pot all three paid into, holding 5 SWARM.
    entry({ type: "coin_transfer", from: "old-escrow", to: "pub-escrow:table", amount: 2 }),
    ...[member, other, miner].map((m) => entry({ type: "coin_transfer", from: "old-escrow", to: m.userId, amount: 1 })),
    ...await Promise.all([member, other, miner].map((m) => signed(m, { to: "pub-escrow:table", amount: 1, meta: { kind: "pub_buyin" } }))),
    // Old entries could take more than an account had, which leaves it below zero.
    entry({ type: "coin_transfer", from: other.userId, to: "vault:content", amount: 20 }),
  ], before, miner);
  expect(await chain.appendPeerBlock(history)).toBe(true);
  expect(chain.getConfirmedBalance(member.userId)).toBe(10);
});

const accepts = async (...txs: Tx[]) => chain.appendPeerBlock(await forge(chain, txs, after(chain.getChain().length), miner));

describe("entry-proof fork", () => {
  it("starts at the cutoff, and an unreadable stamp counts as after it", () => {
    expect(blockRequiresProof({ timestamp: before })).toBe(false);
    expect(blockRequiresProof({ timestamp: new Date(ENTRY_PROOF_CUTOFF_MS).toISOString() })).toBe(true);
    expect(blockRequiresProof({ timestamp: "garbage" })).toBe(true);
  });

  it("accepts a member's own signed entries of every kind the app writes", async () => {
    const own = ["credit_sync", "achievement_wrap", "badge_wrap", "reward_claim", "nft_mint", "nft_transfer", "nft_burn", "coin_transfer",
      "token_burn", "coin_deploy", "profile_token_deploy", "token_wrap", "post_lock", "post_unlock", "creator_token_buy",
      "creator_token_earnings_withdraw", "coin_market_list", "coin_market_reserve", "coin_market_confirm_payment",
      "coin_market_settle", "coin_market_cancel", "coin_market_dispute"] as const;
    const txs = await Promise.all(own.map((type) => signed(member, { type })));
    expect(await accepts(...txs, await signed(member, { type: "token_mint", tokenId: "tok", to: other.userId, amount: 500 }))).toBe(true);
    // Creator tokens are counted in tokens: nobody's SWARM moved.
    expect(chain.getConfirmedBalance(member.userId)).toBe(10);
    expect(chain.getConfirmedBalance(other.userId)).toBe(-20);
  });

  it("refuses entries that are unsigned, signed by someone else or changed after signing", async () => {
    const honest = await signed(member, { type: "credit_sync", amount: 5 });
    expect(await accepts({ ...honest, signature: "" })).toBe(false);
    expect(await accepts({ ...honest, signature: "pending" })).toBe(false);
    expect(await accepts({ ...honest, amount: 50 })).toBe(false);
    expect(await accepts(await signed(other, { type: "credit_sync", from: member.userId }))).toBe(false);
    expect(await accepts(honest, honest)).toBe(false);
    expect(await accepts(honest)).toBe(true);
    expect(await accepts(honest)).toBe(false);
  });

  it("refuses kinds it has no rule for, odd amounts and entries of another chain", async () => {
    for (const type of ["cross_chain_swap", "cell_transfer", "external_reconcile", "mintme_community_payout", "wallet_link", "made_up"]) {
      expect(await accepts(await signed(member, { type: type as Tx["type"] })), type).toBe(false);
    }
    expect(await accepts(await signed(member, { type: "token_mint", to: member.userId, amount: 5 }))).toBe(false);
    for (const odd of [{ amount: -1 }, { fee: -1 }, { amount: "5" as unknown as number }, { chainId: "DEV" }]) {
      expect(await accepts(await signed(member, { type: "nft_mint", ...odd })), JSON.stringify(odd)).toBe(false);
    }
  });

  it("moves only SWARM that is there, whatever the kind of entry", async () => {
    for (const type of ["coin_transfer", "token_burn", "coin_market_list"] as const) {
      expect(await accepts(await signed(member, { type, to: "vault:x", amount: 10.5 })), type).toBe(false);
    }
    expect(await accepts(await signed(member, { type: "coin_transfer", to: "vault:x", amount: 6 }), await signed(member, { type: "token_burn", to: "0x0", amount: 6 }))).toBe(false);
    expect(await accepts(await signed(member, { type: "coin_transfer", to: "vault:x", amount: 6 }), await signed(member, { type: "token_burn", to: "0x0", amount: 4 }))).toBe(true);
    expect(chain.getConfirmedBalance(member.userId)).toBe(0);
  });

  it("lets a member carry out a funded vault payout under their own signature", async () => {
    const payout = { type: "token_transfer", from: "pub-escrow:table", to: other.userId, amount: 5 } as const;
    expect(await accepts(entry(payout))).toBe(false);
    expect(await accepts(await signed(member, { ...payout, amount: 5.5 }))).toBe(false);
    expect(await accepts(await signed(member, payout))).toBe(true);
    expect(chain.getConfirmedBalance(other.userId)).toBe(-15);
    // Only the community pool pays out this way, and only to what it holds.
    expect(await accepts(await signed(member, { type: "credit_lock", from: member.userId, to: other.userId, amount: 1 }))).toBe(false);
    expect(await accepts(await signed(member, { type: "nft_mint", from: "pub-escrow:table" }))).toBe(false);
  });

  it("has the receiving member sign what they take out", async () => {
    for (const type of ["creator_token_sell", "token_extract", "post_extract_payments"] as const) {
      expect(await accepts(await signed(other, { type, from: "coin-1", to: member.userId })), type).toBe(false);
      expect(await accepts(await signed(member, { type, from: "coin-1", to: member.userId })), type).toBe(true);
    }
    expect(await accepts(await signed(member, { type: "nft_mint", from: "system", to: member.userId }))).toBe(true);
    expect(await accepts(await signed(member, { type: "nft_mint", from: "system", to: other.userId }))).toBe(false);
  });

  it("asks no balance of an entry that takes nothing, even from an account below zero", async () => {
    expect(chain.getConfirmedBalance(other.userId)).toBe(-20);
    expect(await accepts(await signed(other, { type: "nft_mint" }))).toBe(true);
    expect(await accepts(await signed(other, { type: "coin_transfer", to: "vault:content", amount: 1 }))).toBe(false);
    const balances = (chain as unknown as { ledgerCache: { state: { balances: Map<string, number> } } }).ledgerCache.state.balances;
    balances.set("system", -50);
    expect(await accepts(await signed(member, { type: "nft_mint", from: "system", to: member.userId }))).toBe(true);
  });

  it("refuses imported tokens the sender does not hold", async () => {
    expect(await accepts(await signed(member, { type: "custom_token_transfer", to: other.userId, amount: 2, meta: { currency: DREAMS } }))).toBe(false);
    expect(await accepts(await signed(member, { type: "custom_token_transfer", to: other.userId, amount: 2, meta: { currency: "CREDITS" } }))).toBe(true);
  });

  it("mines what is proven, keeps our own unsigned entries waiting and lets go of a stranger's", async () => {
    session.user = { id: miner.userId, publicKey: miner.publicKey };
    const mine = await recordEntry(chain, entry({ type: "credit_sync", from: miner.userId, amount: 1 }));
    const payout = await recordEntry(chain, entry({ type: "token_transfer", from: "pub-escrow:table", to: other.userId, amount: 1 }));
    expect([mine.signature, payout.signature]).toEqual(["", ""]);
    const strangers = entry({ type: "credit_sync", from: other.userId, amount: 1 });
    chain.addTransaction(strangers);
    const good = await signed(member, { type: "credit_sync", amount: 1 });
    chain.addTransaction(good);

    const first = await chain.minePendingTransactions(miner.userId, undefined, { signer: miner.signer });
    expect(first!.transactions.filter((tx) => tx.type !== "mining_reward").map((tx) => tx.id)).toEqual([good.id]);
    expect(chain.getPendingTransactions().map((tx) => tx.id)).toEqual([mine.id, payout.id]);

    // The wallet is unlocked: only what this device wrote gets signed.
    session.privateKey = miner.privateKey;
    const planted = entry({ type: "token_burn", from: miner.userId, to: "0x0", amount: 1 });
    chain.addTransaction(planted);
    const announced: [string, boolean | undefined][] = [];
    chain.onTransactionAdded((tx, justSigned) => { if (tx.signature) announced.push([tx.id, justSigned]); });
    expect(await signOwnPendingEntries(chain)).toBe(2);
    // Peers refused the unsigned copies, so the signed ones go out again.
    expect(announced).toEqual([[mine.id, true], [payout.id, true]]);
    expect(unsignedEntryIds()).toEqual([]);
    clock.now += 30_000;
    const second = await chain.minePendingTransactions(miner.userId, undefined, { signer: miner.signer });
    clock.now -= 30_000;
    expect(second!.transactions.filter((tx) => tx.type !== "mining_reward").map((tx) => tx.id)).toEqual([mine.id, payout.id]);
    expect(await ledgerSigner(second!.transactions.find((tx) => tx.id === payout.id)!)).toBe(miner.userId);
  });
});

describe("who signs an entry", () => {
  it("names the signer for each kind, and nobody for the rest", () => {
    const id = "aabbccddeeff0011";
    expect(requiredSigner(entry({ type: "token_burn", from: id }))).toBe("from");
    expect(requiredSigner(entry({ type: "token_transfer", from: "trading-stand:x" }))).toBe("member");
    expect(requiredSigner(entry({ type: "credit_lock", from: "community-pool" }))).toBe("member");
    expect(requiredSigner(entry({ type: "external_withdraw", from: id, meta: { currency: DREAMS } }))).toBe("from");
    expect(requiredSigner(entry({ type: "external_withdraw", from: id, meta: { currency: "SWARM" } }))).toBeNull();
    expect(requiredSigner(entry({ type: "token_transfer", from: "system" }))).toBeNull();
    expect(requiredSigner(entry({ type: "token_transfer", from: `0x${"1".repeat(40)}` }))).toBeNull();
    expect(movesTokenOnly({ type: "token_mint", tokenId: "tok", timestamp: before })).toBe(false);
  });

  it("does not take a malformed entry for one with a rule of its own", async () => {
    expect(await isProvenEntry(entry({ type: "wallet_tip", id: "" }))).toBe(false);
  });
});
