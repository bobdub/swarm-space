import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MintMeMiningService } from "./MintMeMiningService";

const state = vi.hoisted(() => ({
  peers: ["host"], enabled: true, bridge: "wss://files.example.org/mintme-bridge" as string | null,
  peerListener: () => {}, preferenceListener: () => {}, serverListener: () => {},
  start: vi.fn(), stop: vi.fn(), address: vi.fn(), send: vi.fn(async () => true), broadcast: vi.fn(),
  message: (_peerId: string, _payload: unknown) => {}, minerListener: (_snap: { status: string }) => {},
  snapshot: { status: "idle" }, sharePublic: false,
  nativeSync: vi.fn(), ethSync: vi.fn(), customSync: vi.fn(), notify: vi.fn(),
}));
vi.mock("@/hooks/useAuthReady", () => ({ useAuthReady: () => ({ isReady: true, user: { id: "member" } }) }));
vi.mock("@/lib/preview/guestAccess", () => ({ isGuestUser: () => false }));
vi.mock("@/lib/mining/mintmeMinerPreference", () => ({
  getMintMeMinerEnabled: () => state.enabled,
  getMintMeMinerEndpoint: () => state.bridge,
  // As the real one: the public bridge only, never the local one.
  getMintMeBridgeUrl: () => (state.bridge?.startsWith("wss://") ? state.bridge : null),
  getMintMeMinerServer: () => (state.bridge ? { id: "srv", sharePublic: state.sharePublic, paused: false } : null),
  MINTME_BRIDGE_PATH: "/mintme-bridge",
  onMintMeMinerEnabledChange: (listener: () => void) => { state.preferenceListener = listener; return () => {}; },
}));
vi.mock("@/lib/p2p/swarmMesh.standalone", () => ({ getSwarmMeshStandalone: () => ({
  getConnectedPeers: () => state.peers, getPhase: () => "online", getPeerId: () => "member",
  onPeersChange: (listener: () => void) => { state.peerListener = listener; listener(); return () => {}; },
  onPhaseChange: () => () => {}, send: state.send, broadcast: state.broadcast,
  onMessage: (_channel: string, handler: typeof state.message) => { state.message = handler; return () => {}; },
}) }));
vi.mock("@/lib/blockchain/mintmeMiner/miner", () => ({ MINTME_NEEDS_WALLET_MESSAGE: "Unlock", getMintMeMiner: () => ({
  start: state.start, stop: state.stop, get snapshot() { return state.snapshot; },
  subscribe: (listener: typeof state.minerListener) => { state.minerListener = listener; listener(state.snapshot); return () => {}; },
}) }));
vi.mock("@/lib/blockchain/wallets/nativeMintmeDirect", () => ({ syncNativeMintMeDeposits: state.nativeSync }));
vi.mock("@/lib/blockchain/wallets/nativeEth", () => ({ syncNativeEthDeposits: state.ethSync }));
vi.mock("@/lib/blockchain/deposits/customTokens", () => ({
  customTokenRef: (t: { address: string; network?: string }) => (t.network === "ethereum" ? `eth:${t.address}` : t.address).toLowerCase(),
  customTokenNetwork: (t: { network?: string }) => t.network ?? "mintme",
  hydrateCustomTokens: async () => [],
  listCustomTokens: () => [{ address: "dreams", symbol: "DREAMS", decimals: 12 }, { address: "other", symbol: "OTHER", decimals: 18 }],
  syncCustomTokenDeposits: state.customSync,
}));
vi.mock("@/lib/notifications", () => ({ notifySystem: state.notify }));
vi.mock("@/lib/blockchain/wallets/coldKey", () => ({ getColdKeyReceivingAddress: state.address }));
vi.mock("@/lib/blockchain/mintmeMiner/autoClaim", () => ({ createMeshAutoClaim: async () => ({ start: () => {}, stop: () => {}, tick: async () => {} }) }));
vi.mock("@/lib/storage/providers/personalServerStore", () => ({
  subscribePersonalServers: (listener: () => void) => { state.serverListener = listener; return () => {}; },
}));

const own = `0x${"2".repeat(40)}`;
const host = `0x${"1".repeat(40)}`;
const shares = (call: number) => state.start.mock.calls[call][0].routes.map((r: { address: string; percent: number }) => [r.address, r.percent]);
beforeEach(() => { vi.clearAllMocks(); state.peers = ["host"]; state.enabled = true; state.sharePublic = false; state.snapshot = { status: "idle" }; state.bridge = "wss://files.example.org/mintme-bridge"; state.address.mockResolvedValue(own); state.nativeSync.mockResolvedValue(0); state.ethSync.mockResolvedValue(0); state.customSync.mockResolvedValue(0); });
afterEach(() => vi.useRealTimers());
describe("app-wide MintMe lifecycle", () => {
  it("checks every imported contract every two minutes, even when native sync fails", async () => {
    vi.useFakeTimers();
    state.nativeSync.mockRejectedValue(new Error("unreachable"));
    state.customSync.mockImplementation(async (_owner: string, token: string) => {
      if (token === "other") throw new Error("token unavailable");
      return 10;
    });
    const view = render(<MintMeMiningService />);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(state.ethSync).toHaveBeenCalledWith("member");
    expect(state.customSync).toHaveBeenCalledWith("member", "dreams");
    expect(state.customSync).toHaveBeenCalledWith("member", "other");
    expect(state.notify).toHaveBeenCalledWith(expect.objectContaining({ type: "wallet_deposit", title: "10 DREAMS arrived.", link: "/wallet" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(115_000); });
    expect(state.customSync).toHaveBeenCalledTimes(4);
    view.unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(state.customSync).toHaveBeenCalledTimes(4);
  });
  it("stops immediately when the last mesh connection leaves and restarts on reconnection", async () => {
    const view = render(<MintMeMiningService />);
    await waitFor(() => expect(state.start).toHaveBeenCalledOnce());
    act(() => { state.peers = []; state.peerListener(); });
    expect(state.stop).toHaveBeenLastCalledWith("needs-mesh", "Waiting for a mesh connection.");
    act(() => { state.peers = ["host"]; state.peerListener(); });
    expect(state.start).toHaveBeenCalledTimes(2);
    view.unmount();
  });
  it("stops mining when the switch turns off", async () => {
    const view = render(<MintMeMiningService />);
    await waitFor(() => expect(state.start).toHaveBeenCalledOnce());
    act(() => { state.enabled = false; state.preferenceListener(); });
    expect(state.stop).toHaveBeenLastCalledWith("off");
    view.unmount();
  });
  it("mines through the personal server bridge and stops when the server is removed", async () => {
    const view = render(<MintMeMiningService />);
    await waitFor(() => expect(state.start).toHaveBeenCalledOnce());
    expect(state.start).toHaveBeenCalledWith(expect.objectContaining({ proxyUrl: "wss://files.example.org/mintme-bridge" }));
    act(() => { state.bridge = null; state.serverListener(); });
    expect(state.stop).toHaveBeenLastCalledWith("needs-proxy", expect.stringContaining("personal server"));
    view.unmount();
  });
  it("keeps 95% on the owner's own device", async () => {
    const view = render(<MintMeMiningService />);
    await waitFor(() => expect(state.start).toHaveBeenCalledOnce());
    expect(shares(0)).toEqual([[own, 95], [expect.any(String), 5]]);
    view.unmount();
  });
  it("waits for an unlock when the member's receiving address is unknown", async () => {
    state.address.mockRejectedValueOnce(new Error("locked"));
    const view = render(<MintMeMiningService />);
    await waitFor(() => expect(state.stop).toHaveBeenLastCalledWith("needs-vault", "Unlock"));
    expect(state.start).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new Event("wallet-lock-changed")); });
    await waitFor(() => expect(state.start).toHaveBeenCalledOnce());
    view.unmount();
  });
  it("never starts without a personal server", async () => {
    state.bridge = null;
    const view = render(<MintMeMiningService />);
    await waitFor(() => expect(state.stop).toHaveBeenCalledWith("needs-proxy", expect.any(String)));
    expect(state.start).not.toHaveBeenCalled();
    view.unmount();
  });
  it("mines through a connected peer's shared bridge and stops when the peer stops sharing", async () => {
    state.bridge = null;
    const view = render(<MintMeMiningService />);
    await waitFor(() => expect(state.send).toHaveBeenCalledWith("mintme-bridge-share", "host", { kind: "ask" }));
    act(() => state.message("host", { kind: "offer", url: "wss://host.example.org/mintme-bridge", owner: host }));
    await waitFor(() => expect(state.start).toHaveBeenCalledWith(expect.objectContaining({ proxyUrl: "wss://host.example.org/mintme-bridge" })));
    expect(shares(0)).toEqual([[host, 85], [own, 10], [expect.any(String), 5]]);
    act(() => state.message("host", { kind: "withdraw" }));
    expect(state.stop).toHaveBeenLastCalledWith("needs-proxy", expect.any(String));
    view.unmount();
  });
  it("never starts from a peer's offer while the switch is off", async () => {
    state.bridge = null; state.enabled = false;
    const view = render(<MintMeMiningService />);
    await waitFor(() => expect(state.send).toHaveBeenCalled());
    act(() => state.message("host", { kind: "offer", url: "wss://host.example.org/mintme-bridge", owner: host }));
    expect(state.start).not.toHaveBeenCalled();
    view.unmount();
  });
  it("offers its bridge once it is mining with sharing on, and withdraws it on an error", async () => {
    state.sharePublic = true;
    const view = render(<MintMeMiningService />);
    await waitFor(() => expect(state.start).toHaveBeenCalledOnce());
    expect(state.broadcast).not.toHaveBeenCalled();
    act(() => { state.snapshot = { status: "mining" }; state.minerListener(state.snapshot); });
    expect(state.broadcast).toHaveBeenLastCalledWith("mintme-bridge-share", { kind: "offer", url: "wss://files.example.org/mintme-bridge", owner: own });
    act(() => { state.snapshot = { status: "error" }; state.minerListener(state.snapshot); });
    expect(state.broadcast).toHaveBeenLastCalledWith("mintme-bridge-share", { kind: "withdraw" });
    view.unmount();
  });
  it("mines through Swarm Browser's local bridge and never offers it, even with sharing on", async () => {
    state.bridge = "swarm://local/mintme-bridge";
    state.sharePublic = true;
    const view = render(<MintMeMiningService />);
    await waitFor(() => expect(state.start).toHaveBeenCalledWith(expect.objectContaining({ proxyUrl: "swarm://local/mintme-bridge" })));
    act(() => { state.snapshot = { status: "mining" }; state.minerListener(state.snapshot); });
    act(() => state.message("peer", { kind: "ask" }));
    expect(state.broadcast).not.toHaveBeenCalled();
    expect(JSON.stringify(state.send.mock.calls)).not.toContain("offer");
    view.unmount();
  });
  it("keeps the bridge private while sharing is off", async () => {
    const view = render(<MintMeMiningService />);
    await waitFor(() => expect(state.start).toHaveBeenCalledOnce());
    act(() => { state.snapshot = { status: "mining" }; state.minerListener(state.snapshot); });
    expect(state.broadcast).not.toHaveBeenCalled();
    view.unmount();
  });
  it("tries again a minute after the pool connection drops", async () => {
    const view = render(<MintMeMiningService />);
    await waitFor(() => expect(state.start).toHaveBeenCalledOnce());
    vi.useFakeTimers();
    act(() => { state.snapshot = { status: "error" }; state.minerListener(state.snapshot); });
    act(() => { vi.advanceTimersByTime(59_000); });
    expect(state.start).toHaveBeenCalledOnce();
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(state.start).toHaveBeenCalledTimes(2);
    view.unmount();
  });
  it("does not recreate an unavailable worker on unrelated peer updates", async () => {
    const view = render(<MintMeMiningService />);
    await waitFor(() => expect(state.start).toHaveBeenCalledOnce());
    act(() => { state.peerListener(); state.peerListener(); });
    expect(state.start).toHaveBeenCalledOnce();
    view.unmount();
  });
});