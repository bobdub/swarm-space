import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../storage", () => ({ getChainState: async () => null, saveChainState: async () => {}, saveBlock: async () => {} }));
const clock = vi.hoisted(() => ({ now: Date.parse("2026-12-26T12:00:00Z") }));
vi.mock("@/lib/time/networkClock", () => ({ networkNow: () => clock.now }));

const { SWARM_CONFIG } = await import("../types");
SWARM_CONFIG.difficulty = 2;
const { SwarmChain, getSwarmChain } = await import("../chain");
const { calculateMerkleRoot } = await import("../crypto");
const { genIdentityKeyPair, computeUserId } = await import("@/lib/crypto");
const { headerFor, signerFromKeys } = await import("../blockHeader");
const { SWARM_CHECKPOINT, contradictsCheckpoint, holdsCheckpoint } = await import("../checkpoint");
const { resolveFork } = await import("../chainHealthBridge");
type Chain = InstanceType<typeof SwarmChain>;
type Block = ReturnType<Chain["getChain"]>[number];
type Signer = ReturnType<typeof signerFromKeys>;

let miner: Signer;
beforeAll(async () => {
  const keys = await genIdentityKeyPair();
  miner = signerFromKeys(await computeUserId(keys.publicKey), keys.publicKey, keys.privateKey);
});

let seq = 0;
const at = (beat: number) => new Date(clock.now - 1_200_000 + beat * 30_000).toISOString();
async function extend(blocks: Block[], beat: number, options: { difficulty?: number; legacy?: boolean; stamp?: string } = {}): Promise<Block[]> {
  const prev = blocks[blocks.length - 1];
  const timestamp = options.stamp ?? at(beat);
  const base = { type: "mining_reward", from: "system", timestamp, signature: "", publicKey: "", nonce: 0, fee: 0 };
  const transactions = [{ ...base, id: `r${++seq}`, to: miner.userId, amount: 47.5 }, { ...base, id: `p${seq}`, to: "community-pool", amount: 2.5 }];
  const block = {
    index: prev.index + 1, timestamp, transactions, previousHash: prev.hash, hash: "", nonce: 0,
    difficulty: options.difficulty ?? SWARM_CONFIG.difficulty, miner: miner.userId, merkleRoot: await calculateMerkleRoot(transactions as never),
    ...(options.legacy ? {} : headerFor(prev, Date.parse(timestamp), miner)),
  };
  const mined = await (new SwarmChain() as unknown as { mineBlock(b: unknown): Promise<Block> }).mineBlock(block);
  return [...blocks, options.legacy ? mined : { ...mined, producerSignature: await miner.sign(mined.hash) }];
}
async function run(blocks: Block[], beats: number[]): Promise<Block[]> {
  for (const beat of beats) blocks = await extend(blocks, beat);
  return blocks;
}
async function chainWith(blocks: Block[] | null, checkpoint: { height: number; hash: string } | null = null): Promise<Chain> {
  const chain = new SwarmChain(checkpoint);
  await chain.whenReady();
  if (blocks) (chain as unknown as { chain: Block[] }).chain = blocks.slice();
  return chain;
}
const genesis = async () => (await chainWith(null)).getChain();

describe("the shared chain's checkpoint", () => {
  it("is the block read from the live chain, and the app's chain is held to it", () => {
    expect(SWARM_CHECKPOINT).toEqual({ height: 8758, hash: "0000ae6adfbbf3438f9aa490199803095ad298158a114ca260b38ca68dad3710" });
    expect((getSwarmChain() as unknown as { checkpoint: unknown }).checkpoint).toEqual(SWARM_CHECKPOINT);
  });

  it("tells a chain that holds it from one that is short or different", () => {
    const point = { height: 1, hash: "b" };
    expect(holdsCheckpoint([{ hash: "a" }, { hash: "b" }], point)).toBe(true);
    expect(holdsCheckpoint([{ hash: "a" }], point)).toBe(false);
    expect(contradictsCheckpoint([{ hash: "a" }], point)).toBe(false);
    expect(contradictsCheckpoint([{ hash: "a" }, { hash: "x" }], point)).toBe(true);
    expect(holdsCheckpoint([], null)).toBe(true);
  });

  it("refuses a longer history without the checkpoint, and replaces one that lacks it", async () => {
    const root = await genesis();
    const shared = await run(root, [1, 2, 3]);
    const rival = await run(root, [1, 2, 3, 4, 5, 6]);
    const point = { height: 2, hash: shared[2].hash };

    const home = await chainWith(shared, point);
    expect(await home.adoptPeerChain(rival)).toBe("invalid");
    expect(home.getLatestBlock().hash).toBe(shared[3].hash);

    // A device on the rival history moves over, though it has more blocks.
    const lost = await chainWith(rival, point);
    expect(await lost.minePendingTransactions(miner.userId, undefined, { allowEmpty: true, signer: miner })).toBeNull();
    expect(await lost.adoptPeerChain(shared)).toBe("adopted");
    expect(await lost.minePendingTransactions(miner.userId, undefined, { allowEmpty: true, signer: miner })).not.toBeNull();
  });

  it("waits for the checkpoint rather than settling for a history that hasn't reached it", async () => {
    const root = await genesis();
    const shared = await run(root, [1, 2, 3]);
    const fresh = await chainWith(null, { height: 2, hash: shared[2].hash });
    expect(await fresh.adoptPeerChain(shared.slice(0, 2))).toBe("kept");
    expect(await fresh.adoptPeerChain(shared)).toBe("adopted");
  });

  it("refuses a different block at the checkpoint's height when it arrives on its own", async () => {
    const [root, one] = await run(await genesis(), [1]);
    const right = await extend([root, one], 2), wrong = await extend([root, one], 3);
    const chain = await chainWith([root, one], { height: 2, hash: right[2].hash });
    expect(await chain.appendPeerBlock(wrong[2])).toBe(false);
    expect(await chain.appendPeerBlock(right[2])).toBe(true);
  });

  it("asks every later block for full work and a signed header, whatever its stamp", async () => {
    const shared = await run(await genesis(), [1]);
    const point = { height: 1, hash: shared[1].hash };
    const chain = await chainWith(shared, point);
    const old = "2026-11-01T00:00:00.000Z";
    expect(await chain.appendPeerBlock((await extend(shared, 2, { difficulty: 1 }))[2])).toBe(false);
    expect(await chain.appendPeerBlock((await extend(shared, 2, { legacy: true, stamp: old }))[2])).toBe(false);
    expect(await chain.appendPeerBlock((await extend(shared, 2))[2])).toBe(true);
    // Below the checkpoint the hash already settles it, so easier old blocks stay valid.
    const early = await extend(await genesis(), 0, { difficulty: 1, legacy: true, stamp: old });
    const later = await extend(early, 2);
    const synced = await chainWith(null, { height: 2, hash: later[2].hash });
    expect(await synced.isValidPeerChain(later)).toBe(true);
    // Without a checkpoint there is nothing to vouch for them.
    expect(await (await chainWith(null)).isValidPeerChain(later)).toBe(false);
  });
});

describe("fork choice", () => {
  const block = (hash: string, difficulty = 4) => ({ hash, difficulty, transactions: [] }) as unknown as Block;
  const root = [block("g"), block("s")];

  it("prefers more work after the split, then the lower tip hash", () => {
    expect(resolveFork([...root, block("a")], [...root, block("b"), block("c")])).toBe("replace");
    expect(resolveFork([...root, block("b"), block("c")], [...root, block("a")])).toBe("keep");
    // One harder block outweighs two easier ones.
    expect(resolveFork([...root, block("a"), block("b")], [...root, block("z", 5)])).toBe("replace");
    expect(resolveFork([...root, block("b")], [...root, block("a")])).toBe("replace");
    expect(resolveFork([...root, block("a")], [...root, block("b")])).toBe("keep");
  });

  it("brings two devices to the same chain whichever one they started from, however deep the split", () => {
    const side = (name: string) => [...root, ...Array.from({ length: 40 }, (_, i) => block(`${name}${i}`))];
    const a = side("a"), b = side("b");
    const pick = (mine: Block[], theirs: Block[]) => (resolveFork(mine, theirs) === "replace" ? theirs : mine);
    expect(pick(a, b)).toBe(pick(b, a));
  });
});
