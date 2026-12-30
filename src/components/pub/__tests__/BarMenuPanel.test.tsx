import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/lib/auth", () => ({ getCurrentUser: () => ({ id: "alice", username: "alice", displayName: "Alice" }) }));
const donate = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/preview/guestAccess", () => ({ isGuestUser: () => false }));
vi.mock("@/lib/blockchain/creditWrapping", () => ({ donateToRewardPool: donate }));
vi.mock("@/lib/store", () => ({ get: async () => undefined }));
vi.mock("@/lib/blockchain/token", () => ({ getSpendableSwarmBalance: async () => 10 }));
vi.mock("@/lib/streaming/webrtcSignalingBridge.standalone", () => ({ getLocalMeshPeerId: () => "mesh-alice" }));
vi.mock("@/lib/blockchain/chain", () => ({
  getSwarmChain: () => ({
    whenReady: async () => {},
    getChain: () => [],
    getPendingTransactions: () => [{
      id: "t1", type: "pool_donate", from: "alice", to: "community-pool", amount: 2, timestamp: new Date().toISOString(),
      signature: "", publicKey: "", nonce: 0, fee: 0,
      meta: { barTab: 1, drink: "red-dragon-stout", drinkName: "Red Dragon Stout", qty: 1, marketVaultFunding: "donation" },
    }],
  }),
}));

import { BarMenuPanel } from "../BarMenuPanel";
import { activeDrinkHolders } from "@/lib/pub/drinks";
import { orderAtBar } from "@/lib/pub/barOrders";
import { _resetPlayModeForTest, setMeshOnline } from "@/lib/world/playMode";
import { blocksLook } from "@/lib/brain/lookGuard";
import { _resetLifeForTest, bindLifeUser, damageLife, getLife } from "@/lib/brain/life/lifeStore";

describe("BarMenuPanel", () => {
  beforeEach(() => { donate.mockClear(); _resetPlayModeForTest({ online: true }); });

  it("shows the menu and the patron's own record on the bar tab", async () => {
    render(<BarMenuPanel selfId="alice" username="Alice" onClose={() => {}} />);
    expect(screen.getByText(/Green Cat Ale/)).toBeTruthy();
    fireEvent.click(await screen.findByText(/Bar tab · 1/));
    await waitFor(() => expect(screen.getByText("Your usual")).toBeTruthy());
    expect(screen.getAllByText(/Red Dragon Stout/).length).toBeGreaterThan(0);
    expect(screen.getByText("2 SWARM")).toBeTruthy();
  });

  it("takes no orders offline, and opens again when the mesh is back", async () => {
    _resetPlayModeForTest({ online: false });
    render(<BarMenuPanel selfId="alice" username="Alice" onClose={() => {}} />);
    expect(screen.getByText(/You're offline/)).toBeTruthy();
    expect(screen.queryAllByText(/^Order ·/)).toHaveLength(0);
    act(() => setMeshOnline(true));
    await waitFor(() => expect(screen.getAllByText(/^Order ·/).length).toBeGreaterThan(0));
    expect(screen.queryByText(/You're offline/)).toBeNull();
  });

  it("charges nothing when an order is placed offline", async () => {
    _resetPlayModeForTest({ online: false });
    await expect(orderAtBar({ drinkId: "green-cat-ale", qty: 1, bodyIds: ["alice"], fromName: "Alice" })).rejects.toThrow(/offline/);
    expect(donate).not.toHaveBeenCalled();
    _resetPlayModeForTest({ online: true });
    await orderAtBar({ drinkId: "green-cat-ale", qty: 1, bodyIds: ["alice"], fromName: "Alice" });
    expect(donate).toHaveBeenCalledTimes(1);
  });

  it("gives a ghost a free meal, offline too, and offers none to the living", () => {
    localStorage.clear();
    _resetLifeForTest();
    bindLifeUser("alice");
    _resetPlayModeForTest({ online: false });
    render(<BarMenuPanel selfId="alice" username="Alice" onClose={() => {}} />);
    expect(screen.queryByTestId("ghost-meal")).toBeNull();
    act(() => { damageLife(5000, "volcano"); });
    expect(getLife().ghost).toBe(true);
    fireEvent.click(screen.getByText(/get your body back/));
    expect(getLife()).toMatchObject({ ghost: false, health: 1000, hunger: 1000 });
    expect(screen.queryByTestId("ghost-meal")).toBeNull();
    expect(donate).not.toHaveBeenCalled();
  });

  it("keeps presses and scrolls in the menu away from the camera", () => {
    render(<BarMenuPanel selfId="alice" username="Alice" onClose={() => {}} />);
    // A blurb is plain text, not a button: pressing or dragging it must still not turn the view.
    expect(blocksLook(screen.getByText(/Drawn from the village pond/))).toBe(true);
    expect(screen.getByRole("dialog", { name: /drinks menu/i })).toBeTruthy();
  });

  it("sells snacks at the bar and at a stand, which has no drinks", async () => {
    const bar = render(<BarMenuPanel selfId="alice" username="Alice" onClose={() => {}} />);
    expect(screen.queryByText(/Buttered Popcorn/)).toBeNull();
    fireEvent.click(screen.getByText("Snacks"));
    expect(screen.getByText(/Buttered Popcorn/)).toBeTruthy();
    bar.unmount();
    render(<BarMenuPanel stand selfId="alice" username="Alice" onClose={() => {}} />);
    expect(screen.getByRole("dialog", { name: /snack stand/i })).toBeTruthy();
    expect(screen.queryByText("Drinks")).toBeNull();
    const buttons = await screen.findAllByText(/^Order · 1 SWARM$/);
    await waitFor(() => expect((buttons[0].closest("button") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(buttons[0]);
    await waitFor(() => expect(donate).toHaveBeenCalledWith("alice", 1, expect.objectContaining({ barTab: 1, drink: "buttered-popcorn", qty: 1 })));
    await waitFor(() => expect(activeDrinkHolders().find((h) => h.peerId === "mesh-alice")?.itemId).toBe("buttered-popcorn"));
  });

  it("pays an order into the vault as a bar-tab donation", async () => {
    render(<BarMenuPanel selfId="alice" username="Alice" onClose={() => {}} />);
    const buttons = await screen.findAllByText(/^Order · 1 SWARM$/);
    await waitFor(() => expect((buttons[0].closest("button") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(buttons[0]);
    await waitFor(() => expect(donate).toHaveBeenCalledTimes(1));
    expect(donate).toHaveBeenCalledWith("alice", 1, expect.objectContaining({ barTab: 1, drink: "green-cat-ale", qty: 1 }));
  });
});
