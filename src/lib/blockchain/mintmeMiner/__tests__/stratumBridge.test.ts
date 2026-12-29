/** Which bridges the Stratum client connects to: a public wss one, or Swarm Browser's local one, and nothing between. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  inSwarmBrowser, MINTME_LOCAL_BRIDGE, MINTME_LOCAL_BRIDGE_MISSING, MINTME_POOL_LOW_DIFF,
  resolveLocalMintMeBridge, sanitizeStratumProxyUrl, StratumClient, type StratumEvent,
} from "../stratum";

const PLACE = `ws://127.0.0.1:40123/${"ab".repeat(32)}`;
let dialled: string[];
let events: StratumEvent[];

class Socket {
  readyState = 1;
  onopen: (() => void) | null = null; onmessage = null; onerror = null; onclose = null;
  constructor(url: string) { dialled.push(url); }
  send() {}
  close() {}
}

const client = (proxyUrl: string) => new StratumClient({
  proxyUrl, pool: MINTME_POOL_LOW_DIFF, address: `0x${"1".repeat(40)}`, onEvent: (event) => events.push(event),
});
const answer = (body: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => body }) as Response);
const inBrowser = () => vi.stubGlobal("location", { hostname: "swarm.localhost" });

beforeEach(() => { dialled = []; events = []; vi.stubGlobal("WebSocket", Socket); });
afterEach(() => vi.unstubAllGlobals());

describe("the public bridge", () => {
  it("stays public wss only", () => {
    expect(sanitizeStratumProxyUrl("wss://files.example.org/mintme-bridge")).toBe("wss://files.example.org/mintme-bridge");
    for (const bad of ["ws://files.example.org/mintme-bridge", "ws://localhost:7777/mintme-bridge", "wss://localhost/mintme-bridge",
      "wss://swarm.localhost/mintme-bridge", "wss://home.local/mintme-bridge", "wss://127.0.0.1/mintme-bridge", "wss://192.168.1.4/mintme-bridge",
      "wss://[::1]/mintme-bridge", "wss://u:p@files.example.org/mintme-bridge", "wss://files.example.org/mintme-bridge?token=1",
      MINTME_LOCAL_BRIDGE, PLACE]) expect(sanitizeStratumProxyUrl(bad)).toBeNull();
  });

  it("is dialled with the pool it is to reach", () => {
    client("wss://files.example.org/mintme-bridge").connect();
    expect(dialled).toEqual(["wss://files.example.org/mintme-bridge?pool=pool.webchain.network%3A2222"]);
  });

  it("is the only address dialled as given: local and plain ones are refused", () => {
    inBrowser();
    for (const bad of ["ws://localhost:7777/mintme-bridge", "ws://127.0.0.1:7777/mintme-bridge", "wss://localhost:7777/mintme-bridge",
      "ws://files.example.org/mintme-bridge", "http://localhost:7777", PLACE, "swarm://local/other", ""]) client(bad).connect();
    expect(dialled).toEqual([]);
    expect(events.every((event) => event.type === "closed")).toBe(true);
    expect(events).toHaveLength(8);
  });
});

describe("the local bridge", () => {
  it("exists in Swarm Browser only", () => {
    expect(inSwarmBrowser()).toBe(false);
    expect(inSwarmBrowser("swarm.localhost")).toBe(true);
    expect(inSwarmBrowser("swarm-space.lovable.app")).toBe(false);
  });

  it("is not even asked for in an ordinary browser", async () => {
    const fetched = answer({ url: PLACE });
    vi.stubGlobal("fetch", fetched);
    expect(await resolveLocalMintMeBridge()).toBeNull();
    client(MINTME_LOCAL_BRIDGE).connect();
    await vi.waitFor(() => expect(events).toEqual([{ type: "closed", reason: MINTME_LOCAL_BRIDGE_MISSING }]));
    expect(fetched).not.toHaveBeenCalled();
    expect(dialled).toEqual([]);
  });

  it("is dialled where Swarm Browser says, without a pool of the page's choosing", async () => {
    inBrowser();
    const fetched = answer({ url: PLACE });
    vi.stubGlobal("fetch", fetched);
    client(MINTME_LOCAL_BRIDGE).connect();
    await vi.waitFor(() => expect(dialled).toEqual([PLACE]));
    expect(fetched).toHaveBeenCalledWith("/?mintme-bridge", expect.objectContaining({ cache: "no-store" }));
    expect(events).toEqual([]);
  });

  it("takes nothing but a place on this computer under Swarm Browser's word", async () => {
    inBrowser();
    for (const url of ["ws://localhost:7777/mintme-bridge", "ws://127.0.0.1:7777/mintme-bridge", "wss://evil.example.org/mintme-bridge",
      `ws://evil.example.org:40123/${"ab".repeat(32)}`, `ws://127.0.0.1:40123/${"ab".repeat(32)}?pool=evil.example.org:1`,
      `ws://127.0.0.1.evil.example.org:40123/${"ab".repeat(32)}`, null, 7]) {
      vi.stubGlobal("fetch", answer({ url }));
      expect(await resolveLocalMintMeBridge()).toBeNull();
    }
    vi.stubGlobal("fetch", answer({ url: PLACE }, false));
    expect(await resolveLocalMintMeBridge()).toBeNull();
    // An older Swarm Browser, or the Android app, answers with SWARM's page.
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => { throw new SyntaxError("<!doctype"); } }) as unknown as Response));
    expect(await resolveLocalMintMeBridge()).toBeNull();
    client(MINTME_LOCAL_BRIDGE).connect();
    await vi.waitFor(() => expect(events).toEqual([{ type: "closed", reason: MINTME_LOCAL_BRIDGE_MISSING }]));
    expect(dialled).toEqual([]);
  });

  it("is not opened once the miner was stopped while asking", async () => {
    inBrowser();
    let tell: (res: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((done) => { tell = done; })));
    const stopped = client(MINTME_LOCAL_BRIDGE);
    stopped.connect();
    stopped.close();
    tell({ ok: true, json: async () => ({ url: PLACE }) } as Response);
    const next = client(MINTME_LOCAL_BRIDGE);
    vi.stubGlobal("fetch", answer({ url: PLACE }));
    next.connect();
    await vi.waitFor(() => expect(dialled).toEqual([PLACE]));
    expect(events).toEqual([]);
  });
});
