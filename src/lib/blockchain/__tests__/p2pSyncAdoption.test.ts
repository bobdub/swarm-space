import { expect, it, vi } from "vitest";

const chain = vi.hoisted(() => ({ whenReady: async () => {}, getChain: () => [{ hash: "g" }, { hash: "a" }, { hash: "b" }] }));
vi.mock("../chain", () => ({ getSwarmChain: () => chain }));
vi.mock("../cromo/cromoChainBridge", () => ({ braidWithPeer: () => null }));
const { BlockchainP2PSync } = await import("../p2pSync");

it("hands every peer chain to the ledger, which decides with the checkpoint, even one with less work", async () => {
  const received = vi.fn();
  const sync = new BlockchainP2PSync(() => {}, () => {}, received);
  const shorter = [{ hash: "g" }, { hash: "x" }];
  await sync.handleMessage({ type: "blockchain_sync", action: "send_chain", data: { chain: shorter }, timestamp: 0 } as never, "peer");
  expect(received).toHaveBeenCalledWith(shorter);
});
