import { expect, test, vi } from "vitest";

vi.mock("../storage", () => ({ getChainState: async () => null, saveChainState: async () => {}, saveBlock: async () => {}, derivePoolFromChain: async () => null }));
vi.mock("../chainHealthBridge", () => ({ recordBlockAccepted: () => {}, bootstrapChainBridge: () => {} }));

const { SwarmChain } = await import("../chain");
const { genIdentityKeyPair, computeUserId } = await import("@/lib/crypto");
const { signWalletTip } = await import("../wallets/tipSignature");

async function member() {
  const keys = await genIdentityKeyPair();
  return { ...keys, id: await computeUserId(keys.publicKey) };
}

const tip = (from: { id: string; publicKey: string; privateKey: string }, to: string, amount: number, id: string, nonce: number) =>
  signWalletTip({ id, type: "wallet_tip", from: from.id, to, amount, fee: 0, nonce, publicKey: from.publicKey, signature: "",
    timestamp: new Date().toISOString(), meta: { assetId: "chain:SWARM", ticker: "SWARM" } }, from.privateKey);

test("a master that never saw the retiring account's history funds the merge transfer once that history is replayed", async () => {
  const friend = await member();
  const retiring = await member();
  const master = await member();
  const funding = { id: "funding", type: "token_transfer", from: "faucet", to: friend.id, amount: 10,
    fee: 0, nonce: 0, publicKey: "", signature: "", timestamp: new Date().toISOString() } as const;
  const gift = await tip(friend, retiring.id, 6, "gift", 1);
  const merge = await tip(retiring, master.id, 6, "merge", 2);

  // The retiring device's ledger: it received the gift, then sent it on.
  const retiringLedger = new SwarmChain();
  await retiringLedger.whenReady();
  retiringLedger.addTransaction({ ...funding });
  expect(await retiringLedger.acceptWalletTip(gift)).toBe(true);
  expect(await retiringLedger.acceptWalletTip(merge)).toBe(true);

  // The master's ledger holds the friend's funding but nothing about the
  // retiring account, so the merge transfer cannot be funded there yet.
  const masterLedger = new SwarmChain();
  await masterLedger.whenReady();
  masterLedger.addTransaction({ ...funding });
  expect(await masterLedger.acceptWalletTip(merge)).toBe(false);

  // Debits listed before credits still settle: a later pass picks them up.
  const accepted = await masterLedger.acceptPeerHistory([merge, gift]);
  expect(accepted.map((tx) => tx.id)).toEqual(["gift", "merge"]);
  expect(await masterLedger.acceptWalletTip(merge)).toBe(true);
  expect(masterLedger.getBalance(master.id)).toBe(6);
  expect(masterLedger.getBalance(retiring.id)).toBe(0);
});

test("replayed history admits only entries this device can verify on its own", async () => {
  const retiring = await member();
  const chain = new SwarmChain();
  await chain.whenReady();
  const forged = { ...(await tip(retiring, "aabbccddeeff0011", 5, "forged", 1)), amount: 50 };
  const reward = { id: "reward", type: "mining_reward", from: "system", to: retiring.id, amount: 50,
    fee: 0, nonce: 0, publicKey: "", signature: "", timestamp: new Date().toISOString() };
  const entry = (id: string, type: string, from: string) => ({ id, type, from, to: retiring.id, amount: 50,
    fee: 0, nonce: 0, publicKey: "", signature: "", timestamp: new Date().toISOString() }) as never;
  // Entries that only a block could vouch for: unsigned transfers, system
  // mints and vault payouts are refused, even where gossip would take them.
  const unverifiable = [
    entry("coin", "coin_transfer", "aabbccddeeff0011"),
    entry("unsigned", "token_transfer", "aabbccddeeff0011"),
    entry("mint", "token_mint", "system"),
    entry("vault", "token_transfer", "vault:market:global"),
  ];
  const accepted = await chain.acceptPeerHistory([forged, reward as never, ...unverifiable]);
  expect(accepted).toEqual([]);
  expect(chain.getBalance(retiring.id)).toBe(0);
});
