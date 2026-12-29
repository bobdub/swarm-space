/**
 * MintMe miner controller. Everything runs downhill from the Node dashboard
 * switch: when getMintMeMinerEnabled() is false nothing starts, and turning it
 * off stops the pool connection and worker immediately.
 */
import HashWorker from "./hash.worker?worker&inline";
import { getMintMeMinerEnabled, onMintMeMinerEnabledChange, getMintMeMinerEndpoint } from "@/lib/mining/mintmeMinerPreference";
import { StratumClient, MINTME_POOL_LOW_DIFF, type StratumJob } from "./stratum";
import { ShareTracker, type MeshLike } from "./shareTracker";
import { loadSplitTally, MINTME_SPLIT_SEGMENT_MS, nextRoute, saveSplitTally, type PayoutRoute, type SplitTally } from "./miningSplit";
import { fromHex, meetsTarget } from "./hashEngine";

export type MinerStatus = "off" | "idle" | "needs-mesh" | "needs-vault" | "needs-proxy" | "needs-hasher" | "connecting" | "mining" | "error";

export interface MinerSnapshot {
  status: MinerStatus;
  message: string;
  hashrate: number;
  difficulty: number;
  accepted: number;
  rejected: number;
  peerShares: number;
  acceptedWeight: number;
}

export const MINTME_NEEDS_WALLET_MESSAGE = "Unlock your wallet once, so your share of what is mined has somewhere to go.";

/** Closing the tab skips stop(), so the split so far is saved this often. */
const TALLY_SAVE_MS = 15_000;

type Listener = (s: MinerSnapshot) => void;

export class MintMeMiner {
  private snap: MinerSnapshot = { status: getMintMeMinerEnabled() ? "idle" : "off", message: "", hashrate: 0, difficulty: 0, accepted: 0, rejected: 0, peerShares: 0, acceptedWeight: 0 };
  private listeners = new Set<Listener>();
  private client: StratumClient | null = null;
  private worker: Worker | null = null;
  private tracker: ShareTracker | null = null;
  private job: StratumJob | null = null;
  private generation = 0;
  private ready = false;
  private routes: PayoutRoute[] = [];
  private route: PayoutRoute | null = null;
  private tally: SplitTally = { owner: 0, peer: 0, community: 0 };
  private segmentStart = 0;
  private tallySavedAt = 0;
  private connect: ((route: PayoutRoute) => StratumClient) | null = null;
  private hashWindow: { t: number; n: number }[] = [];
  private unsubscribePreference: () => void;

  constructor() {
    this.unsubscribePreference = onMintMeMinerEnabledChange((on) => { if (!on) this.stop("off"); else this.set({ status: "idle", message: "" }); });
  }

  get snapshot() { return this.snap; }
  subscribe(l: Listener) { this.listeners.add(l); l(this.snap); return () => { this.listeners.delete(l); }; }

  /** `routes` divide this device's work between receiving addresses, server owner first. */
  start(opts: { peerId: string; routes: PayoutRoute[]; mesh: (MeshLike & { getConnectedPeers(): string[] }) | null; proxyUrl?: string | null }): void {
    if (!getMintMeMinerEnabled()) { this.set({ status: "off" }); return; }
    if (!opts.mesh?.getConnectedPeers().length) { this.stop("needs-mesh", "Waiting for a mesh connection."); return; }
    if (this.client || this.worker) return;
    if (!opts.routes.length) { this.set({ status: "needs-vault", message: MINTME_NEEDS_WALLET_MESSAGE }); return; }
    const proxyUrl = opts.proxyUrl ?? getMintMeMinerEndpoint();
    if (!proxyUrl) { this.set({ status: "needs-proxy", message: "Waiting for a bridge. Connect to a peer who shares one, or attach a public personal server in Settings → Storage." }); return; }

    this.tracker = new ShareTracker(opts.mesh, () => this.set({ peerShares: this.tracker?.fromPeers.length ?? 0 }));
    this.routes = opts.routes;
    this.tally = loadSplitTally(this.routes[0].address);
    this.connect = (route) => new StratumClient({
      proxyUrl, pool: MINTME_POOL_LOW_DIFF, address: route.address,
      onEvent: (ev) => {
        if (ev.type === "job") {
          this.job = ev.job;
          this.generation += 1;
          this.worker?.postMessage({ type: "job", job: ev.job, generation: this.generation });
          this.set({ difficulty: ev.job.difficulty, status: "mining", message: "" });
        } else if (ev.type === "logged-in") {
          this.worker?.postMessage({ type: "start" });
        } else if (ev.type === "share-accepted") {
          const d = ev.difficulty;
          this.tracker?.recordLocal({ minerPeerId: opts.peerId, jobId: ev.jobId, difficulty: d, acceptedAt: Date.now() });
          this.set({ accepted: this.snap.accepted + 1, acceptedWeight: this.snap.acceptedWeight + d });
        } else if (ev.type === "share-rejected") {
          this.set({ rejected: this.snap.rejected + 1 });
        } else if (ev.type === "closed") {
          this.stop("error", ev.reason);
        }
      },
    });
    this.route = nextRoute(this.routes, this.tally);
    this.client = this.connect(this.route);
    this.set({ status: "connecting", message: "Checking the MintMe browser hashing engine…" });
    try {
      const worker = new HashWorker();
      this.worker = worker;
      worker.onmessage = (e) => {
        if (this.worker !== worker || !getMintMeMinerEnabled()) return;
        if (!opts.mesh?.getConnectedPeers().length) { this.stop("needs-mesh", "Waiting for a mesh connection."); return; }
        if (e.data.type === "ready" && !this.ready) {
          this.ready = true;
          this.set({ message: "Hashing engine verified. Connecting to the community pool…" });
          this.segmentStart = Date.now();
          this.client?.connect();
        }
        else this.onWorker(e.data);
      };
      worker.onerror = () => { if (this.worker === worker) this.stop("error", "MintMe hashing stopped unexpectedly."); };
      worker.postMessage({ type: "init" });
    } catch { this.stop("error", "The MintMe browser worker could not start."); }
  }

  dispose(): void { this.stop(); this.unsubscribePreference(); this.listeners.clear(); }

  stop(status: MinerStatus = "idle", message = ""): void {
    if (this.route) saveSplitTally(this.routes[0].address, this.tally);
    this.route = null; this.routes = []; this.connect = null;
    this.client?.close(); this.client = null;
    this.worker?.postMessage({ type: "stop" }); this.worker?.terminate(); this.worker = null;
    this.tracker?.dispose(); this.tracker = null;
    this.job = null; this.hashWindow = [];
    this.ready = false;
    this.set({ status: getMintMeMinerEnabled() ? status : "off", message, hashrate: 0 });
  }

  private onWorker(m: { type: string; count?: number; jobId?: string; generation?: number; nonce?: string; result?: string }) {
    if (m.type === "unavailable") this.stop("needs-hasher", "A verified Lyra2v2-Webchain browser engine is not installed. No hashes or payouts are being generated.");
    else if (m.type === "share" && this.job && m.jobId === this.job.jobId && m.generation === this.generation &&
      m.nonce && /^[0-9a-f]{16}$/i.test(m.nonce) && m.result && /^[0-9a-f]{64}$/i.test(m.result) &&
      meetsTarget(fromHex(m.result), this.job.target)) this.client?.submit(m.jobId, m.nonce, m.result, this.job.difficulty);
    else if (m.type === "hashes") {
      const now = Date.now();
      if (!Number.isSafeInteger(m.count) || (m.count ?? 0) <= 0) return;
      if (this.job && this.route) this.tally[this.route.role] += m.count ?? 0;
      if (this.route && now - this.tallySavedAt >= TALLY_SAVE_MS) { this.tallySavedAt = now; saveSplitTally(this.routes[0].address, this.tally); }
      if (now - this.segmentStart >= MINTME_SPLIT_SEGMENT_MS) this.moveToNextRoute(now);
      this.hashWindow.push({ t: now, n: m.count ?? 0 });
      this.hashWindow = this.hashWindow.filter((h) => now - h.t < 10_000);
      const span = Math.max(1, (now - (this.hashWindow[0]?.t ?? now)) / 1000);
      this.set({ hashrate: this.hashWindow.reduce((a, h) => a + h.n, 0) / span });
    }
  }

  /** Continue for whoever is furthest behind their share; the pool pays each address itself. */
  private moveToNextRoute(now: number) {
    if (!this.route || !this.connect) return;
    this.segmentStart = now;
    saveSplitTally(this.routes[0].address, this.tally);
    const next = nextRoute(this.routes, this.tally);
    if (next === this.route) return;
    this.client?.close();
    this.job = null;
    this.route = next;
    this.client = this.connect(next);
    this.client.connect();
  }

  private set(p: Partial<MinerSnapshot>) {
    this.snap = { ...this.snap, ...p };
    this.listeners.forEach((l) => l(this.snap));
  }
}

let instance: MintMeMiner | null = null;
export function getMintMeMiner(): MintMeMiner {
  return (instance ??= new MintMeMiner());
}
