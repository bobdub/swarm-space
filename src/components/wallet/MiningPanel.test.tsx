import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { MinedSwarm } from "@/hooks/useMinedSwarm";

const state = vi.hoisted(() => ({ swarm: null as unknown }));
vi.mock("@/hooks/useMinedSwarm", () => ({ useMinedSwarm: () => state.swarm }));
vi.mock("@/hooks/useMeshMining", () => ({
  // Busy mesh counters: the old panel turned these into about 116.80 SWARM.
  useMeshMining: () => ({
    enabled: true, active: true, peers: 2,
    stats: {
      blocksMinedTotal: 40, blocksRelayed: 900, peersDiscovered: 20, heartbeatsSent: 5000, heartbeatsReceived: 5000,
      chunksServed: 0, acksReceived: 1000, lastBlockMinedAt: Date.now(), lastHeartbeatAt: Date.now(), confirmedBlocks: 10,
      pendingBlocks: 0, hollowBlocks: 0, confirmedHollowBlocks: 0, lastConfirmedAt: Date.now(), contentMultiplier: 1,
      seedingActive: false, chunksServedSinceLastBlock: 0, blockHeight: 10, consensusFailures: 0, transactionsProcessed: 0, spaceHosted: 0,
    },
  }),
}));
vi.mock("@/contexts/P2PContext", () => ({ useP2PContext: () => ({ stats: { connectedPeers: 2 }, getActivePeerConnections: () => [] }) }));
vi.mock("./MintMeMiningCard", () => ({ MintMeMiningCard: () => null }));

const { MiningPanel } = await import("./MiningPanel");
const nextReward = { full: 47.5, hollow: 23.75 };
const earned = () => screen.getByText("Net SWARM Earned").parentElement?.textContent;

beforeEach(() => { state.swarm = null; });

it("shows nothing earned when no block pays the member, however busy the mesh is", () => {
  state.swarm = { mined: { blocks: 0, net: 0, maturing: 0, pool: 0, last: null }, blocker: null, progress: null, nextReward } satisfies MinedSwarm;
  render(<MiningPanel />);
  expect(earned()).toBe("Net SWARM Earned0 SWARM");
  expect(screen.getByText(/nothing has been paid/)).toBeTruthy();
});

it("shows what the chain paid and what is still maturing", () => {
  state.swarm = {
    mined: { blocks: 3, net: 118.75, maturing: 47.5, pool: 6.25, last: { index: 9000, timestamp: new Date().toISOString(), amount: 47.5, hollow: false } },
    blocker: null, progress: null, nextReward,
  } satisfies MinedSwarm;
  render(<MiningPanel />);
  expect(earned()).toBe("Net SWARM Earned118.75 SWARM");
  expect(screen.getByText(/Paid by 3 blocks/)).toBeTruthy();
  expect(screen.getByText(/47.5 SWARM of it unlocks/)).toBeTruthy();
});

it("says why this device can't mine while the wallet is locked", () => {
  state.swarm = { mined: { blocks: 0, net: 0, maturing: 0, pool: 0, last: null }, blocker: "wallet-locked", progress: null, nextReward } satisfies MinedSwarm;
  render(<MiningPanel />);
  expect(screen.getByRole("status").textContent).toMatch(/wallet is locked/);
});

it("shows how far this device has caught up with the chain", () => {
  state.swarm = { mined: { blocks: 0, net: 0, maturing: 0, pool: 0, last: null }, blocker: "catching-up", progress: { have: 4200, total: 8900 }, nextReward } satisfies MinedSwarm;
  render(<MiningPanel />);
  expect(screen.getByRole("status").textContent).toMatch(/4,200 of 8,900 blocks/);
});
