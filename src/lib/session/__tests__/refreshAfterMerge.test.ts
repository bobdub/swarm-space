import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const order: string[] = [];
  const manager = {
    stopLocalStream: () => { order.push("mic-off"); },
    leaveRoom: async () => { order.push("leave"); },
  };
  return { order, manager, current: manager as typeof manager | null };
});
vi.mock("@/lib/webrtc/manager", () => ({ getExistingWebRTCManager: () => h.current }));

const nav = { reload: () => { h.order.push("reload"); }, replace: (url: string) => { h.order.push(`open ${url}`); } };
const load = () => import("../refreshAfterMerge");

beforeEach(() => {
  vi.resetModules();
  h.order.length = 0;
  h.current = h.manager;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("refresh after a merge", () => {
  it("leaves the call before the page loads again, and only loads once", async () => {
    const { refreshIdentity } = await load();
    await Promise.all([refreshIdentity(undefined, nav), refreshIdentity("/", nav)]);
    expect(h.order).toEqual(["mic-off", "leave", "reload"]);
  });

  it("opens the given page, and still refreshes when there is no call", async () => {
    h.current = null;
    const { refreshIdentity } = await load();
    await refreshIdentity("/brain", nav);
    expect(h.order).toEqual(["open /brain"]);
  });

  it("refreshes the master by itself but leaves the retired device to its owner's choice", async () => {
    await import("@/lib/webrtc/manager");
    vi.stubGlobal("location", nav);
    vi.useFakeTimers();
    const { onMergeFinished, MASTER_REFRESH_DELAY_MS } = await load();
    onMergeFinished("retiring");
    await vi.advanceTimersByTimeAsync(MASTER_REFRESH_DELAY_MS * 4);
    expect(h.order).toEqual(["mic-off", "leave"]);
    h.order.length = 0;
    onMergeFinished("master");
    await vi.advanceTimersByTimeAsync(MASTER_REFRESH_DELAY_MS - 1);
    expect(h.order).toEqual(["mic-off", "leave"]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.order).toEqual(["mic-off", "leave", "mic-off", "leave", "reload"]);
  });
});
