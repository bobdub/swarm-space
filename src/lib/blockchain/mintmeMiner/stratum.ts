/**
 * MintMe (Webchain) Stratum client.
 *
 * Browsers cannot open raw TCP sockets, so the pool is reached through a
 * WebSocket→TCP bridge on the user's own personal server, or on one shared by a
 * connected peer. Without a bridge the miner reports `needs-proxy` and never pretends to be connected.
 *
 * A Personal Server on the same computer (SwarmOS) has no public address. It is reached
 * only as MINTME_LOCAL_BRIDGE, which Swarm Browser alone can turn into a connection.
 */
import { targetValue } from "./hashEngine";
export const MINTME_POOL_LOW_DIFF = "pool.webchain.network:2222";
export const MINTME_POOL_STANDARD = "pool.webchain.network:3333";
export const MINTME_LOW_DIFFICULTY = 12_500;
export interface StratumJob {
  jobId: string;
  blob: string;
  target: string;
  difficulty: number;
  algorithm?: "lyra2v2-webchain";
}

/** Public endpoint only: no credentials, tokens, insecure sockets or private hosts. */
export function sanitizeStratumProxyUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "wss:" || url.username || url.password || url.search || url.hash ||
        !host.includes(".") || host.includes(":") || host.endsWith(".local") || host.endsWith(".localhost") ||
        /^\d+\.\d+\.\d+\.\d+$/.test(host)) return null;
    return url.href;
  } catch { return null; }
}

/**
 * The bridge of a Personal Server on this computer. It is a name, not an address that
 * can be dialled: only Swarm Browser knows where it leads (desktop/src/mintmeBridge.cjs),
 * and it is never offered to peers.
 */
export const MINTME_LOCAL_BRIDGE = "swarm://local/mintme-bridge";
/** Swarm Browser's own address (desktop/src/origin.cjs). The Android app has it too, but no local bridge. */
const SWARM_BROWSER_HOST = "swarm.localhost";
/** What the page asks Swarm Browser to learn where the local bridge is (desktop/src/connection.cjs). */
const LOCAL_BRIDGE_ASK = "/?mintme-bridge";
/** All Swarm Browser ever answers: a place on this computer, under a word made for this run of the app. */
const LOCAL_BRIDGE_PLACE = /^ws:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/[0-9a-f]{64}$/;
export const MINTME_LOCAL_BRIDGE_MISSING = "Mining through this computer's Personal Server needs the newest Swarm Browser on SwarmOS, with the server mounted.";

/** Whether this page runs inside Swarm Browser, the only place the local bridge exists. */
export function inSwarmBrowser(hostname = globalThis.location?.hostname): boolean {
  return hostname === SWARM_BROWSER_HOST;
}

/** Where Swarm Browser has the local bridge for this run, or null when there is none. */
export async function resolveLocalMintMeBridge(): Promise<string | null> {
  if (!inSwarmBrowser()) return null;
  try {
    const res = await fetch(LOCAL_BRIDGE_ASK, { cache: "no-store", credentials: "omit" });
    const said = res.ok ? (await res.json() as { url?: unknown } | null) : null;
    return typeof said?.url === "string" && LOCAL_BRIDGE_PLACE.test(said.url) ? said.url : null;
  } catch { return null; }
}

/** MintMe supports compact and full eight-byte little-endian pool targets. */
export function targetToDifficulty(targetHex: string): number {
  const target = targetValue(targetHex);
  return target > 0n ? Number(0xffffffffffffffffn / target) : 0;
}

/** Difficulty → CryptoNote compact 4-byte little-endian target. */
export function difficultyToTarget(difficulty: number): string {
  const t = Math.max(1, Math.floor(0xffffffff / Math.max(1, difficulty)));
  return (t.toString(16).padStart(8, "0").match(/../g) ?? []).reverse().join("");
}

/** Parse a pool `job` payload (from login result or a `job` notification). */
export function parseJob(raw: unknown): StratumJob | null {
  const j = raw as { job_id?: unknown; blob?: unknown; target?: unknown; algo?: unknown } | null;
  if (!j || typeof j.job_id !== "string" || typeof j.blob !== "string" || typeof j.target !== "string") return null;
  if (!j.job_id.length || j.job_id.length > 256 || j.blob.length < 152 || j.blob.length >= 131072 ||
      !/^(?:[0-9a-f]{2})+$/i.test(j.blob) ||
      (j.algo !== undefined && j.algo !== "lyra2v2-webchain" && j.algo !== "lyra2v2-webchain/1")) return null;
  const difficulty = targetToDifficulty(j.target);
  if (!difficulty) return null;
  return { jobId: j.job_id, blob: j.blob, target: j.target, difficulty, algorithm: "lyra2v2-webchain" };
}

export type StratumEvent =
  | { type: "open" }
  | { type: "logged-in"; workerId: string }
  | { type: "job"; job: StratumJob }
  | { type: "share-accepted"; jobId: string; difficulty: number }
  | { type: "share-rejected"; jobId: string; reason: string }
  | { type: "closed"; reason: string };

export class StratumClient {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private workerId = "";
  private pending = new Map<number, { kind: "login" | "submit"; jobId?: string; difficulty?: number }>();
  /** Counts connects and closes, so a local bridge found after a close is not opened. */
  private attempt = 0;
  private opening = false;

  constructor(
    private readonly opts: { proxyUrl: string; pool: string; address: string; onEvent: (e: StratumEvent) => void },
  ) {}

  /** `proxyUrl` is a public wss bridge or MINTME_LOCAL_BRIDGE. Anything else, such as ws://localhost, is refused. */
  connect(): void {
    if (this.ws || this.opening) return;
    const { proxyUrl } = this.opts;
    if (proxyUrl === MINTME_LOCAL_BRIDGE) {
      const attempt = ++this.attempt;
      this.opening = true;
      void resolveLocalMintMeBridge().then((place) => {
        if (attempt !== this.attempt) return;
        this.opening = false;
        // Swarm Browser's place leads to one pool only, so it is told none.
        if (place) this.open(place);
        else this.opts.onEvent({ type: "closed", reason: MINTME_LOCAL_BRIDGE_MISSING });
      });
      return;
    }
    if (sanitizeStratumProxyUrl(proxyUrl) !== proxyUrl) {
      this.opts.onEvent({ type: "closed", reason: "The mining bridge is not a public wss address." });
      return;
    }
    this.open(`${proxyUrl}?pool=${encodeURIComponent(this.opts.pool)}`);
  }

  private open(url: string): void {
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.opts.onEvent({ type: "open" });
      this.call("login", { login: this.opts.address, pass: "x", agent: "swarm-space-mintme/1" }, { kind: "login" });
    };
    ws.onmessage = (ev) => this.handle(String(ev.data));
    ws.onerror = () => this.opts.onEvent({ type: "closed", reason: "Proxy connection error" });
    ws.onclose = () => this.opts.onEvent({ type: "closed", reason: "Pool connection closed" });
  }

  submit(jobId: string, nonce: string, result: string, difficulty = 0): void {
    if (!this.workerId || !/^[0-9a-f]{16}$/i.test(nonce) || !/^[0-9a-f]{64}$/i.test(result)) return;
    this.call("submit", { id: this.workerId, job_id: jobId, nonce, result }, { kind: "submit", jobId, difficulty });
  }

  close(): void {
    const ws = this.ws;
    this.ws = null;
    this.attempt += 1; this.opening = false;
    this.pending.clear(); this.workerId = "";
    if (ws) { ws.onopen = null; ws.onmessage = null; ws.onclose = null; ws.onerror = null; ws.close(); }
  }

  /** Exposed for tests: process one newline-delimited pool message batch. */
  handle(data: string): void {
    for (const line of data.split("\n")) {
      if (!line.trim()) continue;
      let msg: { id?: number; method?: string; params?: unknown; result?: Record<string, unknown> | null; error?: { message?: string } | null };
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.method === "job") {
        const job = parseJob(msg.params);
        if (job) this.opts.onEvent({ type: "job", job });
        else this.opts.onEvent({ type: "closed", reason: "Unsupported or malformed MintMe mining job." });
        continue;
      }
      const req = typeof msg.id === "number" ? this.pending.get(msg.id) : undefined;
      if (!req) continue;
      if (typeof msg.id === "number") this.pending.delete(msg.id);
      if (req.kind === "login") {
        if (msg.error || !msg.result) { this.opts.onEvent({ type: "closed", reason: msg.error?.message ?? "Login refused" }); continue; }
        this.workerId = String(msg.result.id ?? "");
        const job = parseJob(msg.result.job);
        if (!this.workerId || !job) { this.opts.onEvent({ type: "closed", reason: "Unsupported or malformed MintMe mining job." }); continue; }
        this.opts.onEvent({ type: "logged-in", workerId: this.workerId });
        if (job) this.opts.onEvent({ type: "job", job });
      } else {
        const ok = !msg.error && (msg.result as { status?: string } | null)?.status === "OK";
        this.opts.onEvent(ok
          ? { type: "share-accepted", jobId: req.jobId ?? "", difficulty: req.difficulty ?? 0 }
          : { type: "share-rejected", jobId: req.jobId ?? "", reason: msg.error?.message ?? "Rejected" });
      }
    }
  }

  private call(method: string, params: unknown, meta: { kind: "login" | "submit"; jobId?: string; difficulty?: number }): void {
    if (!this.ws || this.ws.readyState !== 1) return;
    if (this.pending.size >= 64) { this.opts.onEvent({ type: "closed", reason: "Pool responses stalled. Mining paused." }); return; }
    const id = this.nextId++;
    this.pending.set(id, meta);
    this.ws.send(JSON.stringify({ id, jsonrpc: "2.0", method, params }) + "\n");
  }
}
