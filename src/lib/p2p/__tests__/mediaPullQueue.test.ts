import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";
import { StandaloneSwarmMesh } from "../swarmMesh.standalone";

type Result = { changed: boolean; complete: boolean };

/** A mesh with only the media-pull queue wired up; pulls finish on demand. */
function makeMesh() {
  const mesh = Object.create(StandaloneSwarmMesh.prototype) as StandaloneSwarmMesh & Record<string, unknown>;
  mesh.assetPulls = new Map();
  mesh.assetPullQueue = [];
  mesh.activeAssetPull = null;
  mesh.connections = new Map();
  mesh.assetAskedAt = new Map();
  const started: string[] = [];
  const finish = new Map<string, (r: Result) => void>();
  mesh.pullManifestAndChunks = (id: string) => {
    started.push(id);
    return new Promise<Result>((resolve) => finish.set(id, resolve));
  };
  return { mesh, started, finish };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("mesh media pulls run one file at a time", () => {
  it("pulls files FIFO and shares duplicate asks", async () => {
    const { mesh, started, finish } = makeMesh();
    const a = mesh.ensureManifestAndChunks("a");
    const b = mesh.ensureManifestAndChunks("b");
    const c = mesh.ensureManifestAndChunks("c");
    const bAgain = mesh.ensureManifestAndChunks("b");
    expect(bAgain).toBe(b);

    await tick();
    expect(started).toEqual(["a"]);
    expect(mesh.getAssetPullState("a")).toBe("active");
    expect(mesh.getAssetPullState("b")).toBe("queued");

    finish.get("a")!({ changed: true, complete: true });
    await expect(a).resolves.toEqual({ changed: true, complete: true });
    await tick();
    expect(started).toEqual(["a", "b"]);

    finish.get("b")!({ changed: false, complete: false });
    await b;
    await tick();
    expect(started).toEqual(["a", "b", "c"]);
    finish.get("c")!({ changed: false, complete: true });
    await c;
    expect(mesh.getAssetPullState("c")).toBeNull();
  });

  it("lets media someone is opening go next without interrupting the current pull", async () => {
    const { mesh, started, finish } = makeMesh();
    void mesh.ensureManifestAndChunks("a");
    void mesh.ensureManifestAndChunks("b");
    void mesh.ensureManifestAndChunks("c");
    void mesh.ensureManifestAndChunks("viewed", undefined, { next: true });
    await tick();
    expect(started).toEqual(["a"]);

    finish.get("a")!({ changed: false, complete: true });
    await tick();
    await tick();
    expect(started).toEqual(["a", "viewed"]);
  });

  it("keeps the line moving when a pull throws", async () => {
    const { mesh, started } = makeMesh();
    let calls = 0;
    (mesh as Record<string, unknown>).pullManifestAndChunks = async (id: string) => {
      started.push(id);
      if (calls++ === 0) throw new Error("boom");
      return { changed: false, complete: true };
    };
    const a = mesh.ensureManifestAndChunks("a");
    const b = mesh.ensureManifestAndChunks("b");
    await expect(a).resolves.toEqual({ changed: false, complete: false });
    await expect(b).resolves.toEqual({ changed: false, complete: true });
    expect(started).toEqual(["a", "b"]);
  });
});

/** A mesh whose peer hands over `size` pieces per file, writing down the order. */
function makeServedMesh(size: number, onPiece: (ref: string) => void = () => {}) {
  const { mesh } = makeMesh();
  const pieces: string[] = [];
  const stored = new Set<string>();
  const real = StandaloneSwarmMesh.prototype as unknown as Record<string, unknown>;
  Object.assign(mesh, {
    pullManifestAndChunks: real.pullManifestAndChunks,
    pieceParseMs: 0,
    _assetSyncCounters: { manifestsPulled: 0, chunksPulled: 0 },
    isFileBlocked: () => false,
    emitTransferProgress: () => {},
    getManifestFromDB: async (id: string) => ({ chunks: Array.from({ length: size }, (_, i) => `${id}${i}`) }),
    missingChunks: async (refs: string[]) => refs.filter((ref) => !stored.has(ref)),
    requestChunkFromPeers: async (ref: string) => { pieces.push(ref); onPiece(ref); return { ref }; },
    saveChunkToDB: async ({ ref }: { ref: string }) => { stored.add(ref); return true; },
  });
  return { mesh, pieces };
}

describe("a file someone is looking at does not wait for a background file", () => {
  it("goes in after the current piece, and the background file carries on from there", async () => {
    let viewed: Promise<Result> | undefined;
    const { mesh, pieces } = makeServedMesh(3, (ref) => {
      if (ref === "a0") viewed = mesh.ensureManifestAndChunks("v", undefined, { next: true });
    });
    const a = mesh.ensureManifestAndChunks("a");
    const b = mesh.ensureManifestAndChunks("b");
    expect(await a).toEqual({ changed: true, complete: true });
    expect(await viewed).toEqual({ changed: true, complete: true });
    await b;
    expect(pieces).toEqual(["a0", "v0", "v1", "v2", "a1", "a2", "b0", "b1", "b2"]);
  });

  it("serves the files on screen in the order they were asked for, a few pieces at a time", async () => {
    const { mesh, pieces } = makeServedMesh(5);
    await Promise.all(["top", "low"].map((id) => mesh.ensureManifestAndChunks(id, undefined, { next: true })));
    expect(pieces).toEqual([
      "top0", "top1", "top2", "top3", "low0", "low1", "low2", "low3", "top4", "low4",
    ]);
  });

  it("rests in proportion to how long a piece took, longest for background files", async () => {
    const { mesh } = makeMesh();
    const rests: number[] = [];
    Object.assign(mesh, { pieceParseMs: 10, sleep: async (ms: number) => { rests.push(ms); } });
    const rest = (wanted: boolean) => {
      mesh.activePullWanted = wanted;
      return (mesh.restAfterPiece as () => Promise<void>)();
    };
    await rest(false);
    await rest(true);
    expect(rests[0]).toBeGreaterThan(rests[1]);
    mesh.pieceParseMs = 20;
    await rest(true);
    expect(rests[2]).toBe(rests[1] * 2);
  });
});
