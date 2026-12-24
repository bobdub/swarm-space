import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSharedMintMeBridgeUrl, MintMeBridgeSharing, shareableMintMeBridgeUrl } from "../mintmeSharedBridge";
import { setMintMeMinerEnabled } from "../mintmeMinerPreference";
import { updatePersonalServer, upsertPersonalServer } from "@/lib/storage/providers/personalServerStore";

const url = "wss://files.example.org/mintme-bridge";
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
    a.sharing.share(url);
    a.receive("late", { kind: "ask" });
    expect(a.send).toHaveBeenLastCalledWith("mintme-bridge-share", "late", { kind: "offer", url });
  });
  it("keeps the first offer and falls back when its peer leaves", () => {
    a.connect("p1", "p2");
    a.receive("p1", { kind: "offer", url });
    a.receive("p2", { kind: "offer", url: "wss://two.example.org/mintme-bridge" });
    expect(getSharedMintMeBridgeUrl()).toBe(url);
    a.connect("p2");
    expect(getSharedMintMeBridgeUrl()).toBe("wss://two.example.org/mintme-bridge");
    a.connect();
    expect(getSharedMintMeBridgeUrl()).toBeNull();
  });
  it("ignores strangers, unsafe addresses and other paths", () => {
    a.connect("p1");
    a.receive("stranger", { kind: "offer", url });
    for (const bad of ["ws://files.example.org/mintme-bridge", "wss://192.168.1.2/mintme-bridge",
      "wss://u:p@files.example.org/mintme-bridge", "wss://files.example.org/other", 7, null]) a.receive("p1", { kind: "offer", url: bad });
    a.receive("p1", null);
    expect(getSharedMintMeBridgeUrl()).toBeNull();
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
});
