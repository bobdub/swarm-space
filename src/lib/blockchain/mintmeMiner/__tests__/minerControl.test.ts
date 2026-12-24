import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MintMeMiner } from "../miner";
import { MINTME_SPLIT_SEGMENT_MS, payoutRoutes } from "../miningSplit";
import { getMintMeCommunityVaultAddress } from "../communityCustody";
import { upsertPersonalServer } from "@/lib/storage/providers/personalServerStore";
import { setMintMeMinerEnabled } from "@/lib/mining/mintmeMinerPreference";

const owner = "0x3333333333333333333333333333333333333333";
const own = "0x2222222222222222222222222222222222222222";
const vault = "0x1111111111111111111111111111111111111111";
const routes = payoutRoutes(owner, own, vault);
const workers: WorkerStub[] = [];
const sockets: SocketStub[] = [];
class WorkerStub {
  onmessage: ((event: { data: { type: string } }) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() { workers.push(this); }
  emit(type: string) { this.onmessage?.({ data: { type } }); }
}
class SocketStub {
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage = null;
  onerror = null;
  onclose = null;
  send = vi.fn();
  close = vi.fn();
  constructor() { sockets.push(this); }
}
let miner: MintMeMiner;
const mesh = { getConnectedPeers: () => ["peer"], broadcast: vi.fn(), onMessage: () => () => {} };
beforeEach(() => {
  localStorage.clear(); workers.length = 0; sockets.length = 0;
  vi.stubEnv("VITE_MINTME_COMMUNITY_VAULT_ADDRESS", vault);
  vi.stubGlobal("Worker", WorkerStub); vi.stubGlobal("WebSocket", SocketStub);
  setMintMeMinerEnabled(true); upsertPersonalServer({ id: "srv", name: "srv", kind: "https-blob", url: "https://pool.example", scope: "private", capBytes: 1, usedBytes: 0, paused: false, createdAt: 0 });
  miner = new MintMeMiner();
});
afterEach(() => { miner.dispose(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("MintMe custody and master control", () => {
  it("starts no worker or pool connection while the dashboard toggle is off", () => {
    setMintMeMinerEnabled(false);
    miner.start({ peerId: "member", routes, mesh });
    expect(workers).toHaveLength(0); expect(sockets).toHaveLength(0);
    expect(miner.snapshot.status).toBe("off");
  });
  it("falls back to Infinity's MintMe vault, never to a user", () => {
    vi.stubEnv("VITE_MINTME_COMMUNITY_VAULT_ADDRESS", "");
    expect(getMintMeCommunityVaultAddress()).toBe("0x5ea719c834e9d8d360520beea627a0e70553321c");
  });
  it("logs in for the server owner first, without any wallet key", () => {
    miner.start({ peerId: "member", routes, mesh });
    expect(sockets).toHaveLength(0);
    workers[0].emit("ready"); sockets[0].onopen?.();
    const login = JSON.parse(sockets[0].send.mock.calls[0][0]);
    expect(login.params.login).toBe(owner); expect(login.params.pass).toBe("x");
  });
  it("does not mine without a receiving address", () => {
    miner.start({ peerId: "member", routes: [], mesh });
    expect(workers).toHaveLength(0);
    expect(miner.snapshot.status).toBe("needs-vault");
  });
  it("moves between addresses until the work matches 85/10/5, and remembers it after a restart", () => {
    vi.useFakeTimers();
    try {
      const work: Record<string, number> = { [owner]: 0, [own]: 0, [vault]: 0 };
      const blob = "00".repeat(76);
      const job = JSON.stringify({ id: 1, result: { id: "w", job: { job_id: "j", blob, target: "ffffffffffffffff" } } });
      const inner = () => miner as unknown as { client: { handle(data: string): void }; onWorker(m: unknown): void };
      const login = (socket: SocketStub) => {
        socket.onopen?.(); inner().client.handle(job);
        return JSON.parse(socket.send.mock.calls[0][0]).params.login as string;
      };
      for (let visit = 0; visit < 2; visit++) {
        miner.start({ peerId: "member", routes, mesh }); workers.at(-1)!.emit("ready");
        let socket = sockets.at(-1)!; let current = login(socket);
        for (let i = 0; i < 100; i++) {
          vi.advanceTimersByTime(MINTME_SPLIT_SEGMENT_MS);
          work[current] += 1000;
          inner().onWorker({ type: "hashes", count: 1000 });
          if (sockets.at(-1) !== socket) {
            expect(socket.close).toHaveBeenCalledOnce();
            socket = sockets.at(-1)!; current = login(socket);
          }
        }
        expect(miner.snapshot.status).toBe("mining");
        miner.stop();
      }
      expect(work).toEqual({ [owner]: 170_000, [own]: 20_000, [vault]: 10_000 });
    } finally { vi.useRealTimers(); }
  });
  it("remembers a short visit even when the tab closes without stopping the miner", () => {
    vi.useFakeTimers();
    try {
      miner.start({ peerId: "member", routes, mesh }); workers[0].emit("ready"); sockets[0].onopen?.();
      const inner = miner as unknown as { client: { handle(data: string): void }; onWorker(m: unknown): void };
      inner.client.handle(JSON.stringify({ id: 1, result: { id: "w", job: { job_id: "j", blob: "00".repeat(76), target: "ffffffffffffffff" } } }));
      vi.advanceTimersByTime(15_000);
      inner.onWorker({ type: "hashes", count: 1000 });
      const next = new MintMeMiner();
      next.start({ peerId: "member", routes, mesh }); workers[1].emit("ready"); sockets[1].onopen?.();
      expect(JSON.parse(sockets[1].send.mock.calls[0][0]).params.login).toBe(own);
      next.dispose();
    } finally { vi.useRealTimers(); }
  });
  it("connects only once if engine readiness is repeated", () => {
    miner.start({ peerId: "member", routes, mesh });
    workers[0].emit("ready"); workers[0].emit("ready");
    expect(sockets).toHaveLength(1);
  });
  it("rejects stale worker shares and keeps submitted difficulty across a new job", () => {
    miner.start({ peerId: "member", routes, mesh }); workers[0].emit("ready"); sockets[0].onopen?.();
    const client = (miner as unknown as { client: { handle(data: string): void } }).client;
    const blob = "00".repeat(76);
    client.handle(JSON.stringify({ id: 1, result: { id: "w", job: { job_id: "j", blob, target: "ffffffffffffffff", algo: "lyra2v2-webchain" } } }));
    const onWorker = miner as unknown as { onWorker(message: unknown): void };
    const share = { type: "share", jobId: "j", generation: 0, nonce: "0102030405060708", result: "00".repeat(32) };
    onWorker.onWorker(share);
    expect(sockets[0].send).toHaveBeenCalledTimes(1);
    onWorker.onWorker({ ...share, generation: 1 });
    expect(sockets[0].send).toHaveBeenCalledTimes(2);
    client.handle(JSON.stringify({ method: "job", params: { job_id: "new", blob, target: "0000000000000080" } }));
    client.handle(JSON.stringify({ id: 2, result: { status: "OK" } }));
    expect(miner.snapshot.acceptedWeight).toBe(1);
    expect(miner.snapshot.accepted).toBe(1);
  });
  it("turning the dashboard toggle off terminates the worker and closes the pool immediately", () => {
    miner.start({ peerId: "member", routes, mesh }); workers[0].emit("ready");
    setMintMeMinerEnabled(false);
    expect(workers[0].terminate).toHaveBeenCalledOnce(); expect(sockets[0].close).toHaveBeenCalledOnce();
    workers[0].emit("ready");
    expect(sockets).toHaveLength(1); expect(miner.snapshot.hashrate).toBe(0);
    expect(miner.snapshot.status).toBe("off");
  });
  it("never connects to the pool if the current MintMe hashing engine is unavailable", () => {
    miner.start({ peerId: "member", routes, mesh }); workers[0].emit("unavailable");
    expect(sockets).toHaveLength(0); expect(miner.snapshot.status).toBe("needs-hasher");
    expect(miner.snapshot.accepted).toBe(0);
  });
  it("rejects invalid and zero community addresses", () => {
    vi.stubEnv("VITE_MINTME_COMMUNITY_VAULT_ADDRESS", "swarm:member");
    expect(getMintMeCommunityVaultAddress()).toBe("0x5ea719c834e9d8d360520beea627a0e70553321c");
    vi.stubEnv("VITE_MINTME_COMMUNITY_VAULT_ADDRESS", `0x${"0".repeat(40)}`);
    expect(getMintMeCommunityVaultAddress()).toBe("0x5ea719c834e9d8d360520beea627a0e70553321c");
  });
  it("never starts hashing or a socket with zero mesh connections", () => {
    miner.start({ peerId: "member", routes, mesh: { ...mesh, getConnectedPeers: () => [] } });
    expect(miner.snapshot.status).toBe("needs-mesh");
    expect(workers).toHaveLength(0); expect(sockets).toHaveLength(0);
  });
  it("rechecks the connection before a delayed worker becomes ready", () => {
    let peers = ["peer"];
    miner.start({ peerId: "member", routes, mesh: { ...mesh, getConnectedPeers: () => peers } });
    peers = []; workers[0].emit("ready");
    expect(sockets).toHaveLength(0); expect(workers[0].terminate).toHaveBeenCalledOnce();
    expect(miner.snapshot.status).toBe("needs-mesh");
  });
});