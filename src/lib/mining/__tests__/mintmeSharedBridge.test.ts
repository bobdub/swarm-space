import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSharedMintMeBridge, MintMeBridgeSharing, shareableMintMeBridgeUrl } from "../mintmeSharedBridge";
import { getMintMeMinerEndpoint, setMintMeMinerEnabled } from "../mintmeMinerPreference";
import { MINTME_LOCAL_BRIDGE } from "@/lib/blockchain/mintmeMiner/stratum";
import { updatePersonalServer, upsertPersonalServer } from "@/lib/storage/providers/personalServerStore";

const url = "wss://files.example.org/mintme-bridge";
const owner = `0x${"1".repeat(40)}`;
const two = "wss://two.example.org/mintme-bridge";
function node() {
  let peers: string[] = [];
  let handler = (_peerId: string, _payload: unknown) => {};
  const send = vi.fn(async (_channel: string, _peerId: string, _payload: unknown) => true);
  const broadcast = vi.fn();
  const sharing = new MintMeBridgeSharing({
    getConnectedPeers: () => peers, send, broadcast,
    onMessage: (_channel, next) => { handler = next; return () => {}; },
  });
  return {
    sharing, send, broadcast,
    connect: (...next: string[]) => { peers = next; sharing.peersChanged(); },
    receive: (peerId: string, payload: unknown) => handler(peerId, payload),
  };
}

let a: ReturnType<typeof node>;
beforeEach(() => { localStorage.clear(); a = node(); });
afterEach(() => a.sharing.dispose());

describe("sharing the MintMe bridge with peers", () => {
  it("asks each peer once, and again after it reconnects", () => {
    a.connect("p1"); a.connect("p1", "p2"); a.connect("p2"); a.connect("p1", "p2");
    expect(a.send.mock.calls.map((call) => call[1])).toEqual(["p1", "p2", "p1"]);
  });
  it("answers a peer that connects after mining began", () => {
    a.receive("late", { kind: "ask" });
    expect(a.send).not.toHaveBeenCalled();
    a.sharing.share({ url, owner });
    a.receive("late", { kind: "ask" });
    expect(a.send).toHaveBeenLastCalledWith("mintme-bridge-share", "late", { kind: "offer", url, owner });
  });
  it("keeps the first offer and falls back when its peer leaves", () => {
    a.connect("p1", "p2");
    a.receive("p1", { kind: "offer", url, owner });
    a.receive("p2", { kind: "offer", url: two, owner });
    expect(getSharedMintMeBridge()).toEqual({ url, owner });
    a.connect("p2");
    expect(getSharedMintMeBridge()).toEqual({ url: two, owner });
    a.connect();
    expect(getSharedMintMeBridge()).toBeNull();
  });
  it("ignores strangers, unsafe addresses and other paths", () => {
    a.connect("p1");
    a.receive("stranger", { kind: "offer", url, owner });
    for (const bad of ["ws://files.example.org/mintme-bridge", "wss://192.168.1.2/mintme-bridge",
      "wss://u:p@files.example.org/mintme-bridge", "wss://files.example.org/other", 7, null]) a.receive("p1", { kind: "offer", url: bad, owner });
    for (const bad of [undefined, "swarm:member", `0x${"0".repeat(40)}`]) a.receive("p1", { kind: "offer", url, owner: bad });
    a.receive("p1", null);
    expect(getSharedMintMeBridge()).toBeNull();
  });
  it("is shareable only while mining through a server with sharing on", () => {
    upsertPersonalServer({ id: "srv", name: "srv", kind: "https-blob", url: "https://files.example.org", scope: "private", capBytes: 1, usedBytes: 0, paused: false, createdAt: 0 });
    setMintMeMinerEnabled(true);
    expect(shareableMintMeBridgeUrl("mining")).toBeNull();
    updatePersonalServer("srv", { sharePublic: true });
    expect(shareableMintMeBridgeUrl("connecting")).toBeNull();
    expect(shareableMintMeBridgeUrl("mining")).toBe(url);
    setMintMeMinerEnabled(false);
    expect(shareableMintMeBridgeUrl("mining")).toBeNull();
  });

  const local = [MINTME_LOCAL_BRIDGE, "ws://localhost:7777/mintme-bridge", "ws://127.0.0.1:7777/mintme-bridge",
    "wss://localhost/mintme-bridge", "wss://swarm.localhost/mintme-bridge", "wss://home.local/mintme-bridge",
    `ws://127.0.0.1:40123/${"a".repeat(64)}`];

  it("never shares the bridge of a Personal Server on this computer", () => {
    vi.stubGlobal("location", { hostname: "swarm.localhost" });
    try {
      upsertPersonalServer({ id: "home", name: "home", kind: "https-blob", url: "http://localhost:7777", scope: "private", capBytes: 1, usedBytes: 0, paused: false, createdAt: 0, sharePublic: true });
      setMintMeMinerEnabled(true);
      // It is what this device mines through, and still nothing to share.
      expect(getMintMeMinerEndpoint()).toBe(MINTME_LOCAL_BRIDGE);
      expect(shareableMintMeBridgeUrl("mining")).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it("says nothing to peers when handed a local bridge", () => {
    a.connect("p1");
    for (const bad of local) {
      a.sharing.share({ url: bad, owner });
      a.receive("p1", { kind: "ask" });
    }
    const said = [...a.broadcast.mock.calls.map((call) => call[1]), ...a.send.mock.calls.map((call) => call[2])];
    expect(said.filter((message) => (message as { kind: string }).kind === "offer")).toEqual([]);
    expect(JSON.stringify(said)).not.toMatch(/localhost|127\.0\.0\.1|swarm:|\.local/);
  });

  it("takes no local bridge from a peer", () => {
    a.connect("p1");
    for (const bad of local) a.receive("p1", { kind: "offer", url: bad, owner });
    expect(getSharedMintMeBridge()).toBeNull();
  });
});
