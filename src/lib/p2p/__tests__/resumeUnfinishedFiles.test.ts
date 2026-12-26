import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StandaloneSwarmMesh } from "../swarmMesh.standalone";
import { APP_DB_NAME } from "../../blockchain/network";

type Any = Record<string, any>;

async function resetDb(): Promise<void> {
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(APP_DB_NAME);
    req.onsuccess = req.onerror = () => resolve();
  });
  await new Promise<void>((resolve) => {
    const req = indexedDB.open(APP_DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("manifests", { keyPath: "fileId" });
      req.result.createObjectStore("chunks", { keyPath: "ref" });
      req.result.createObjectStore("personalServerSync", { keyPath: "id" });
    };
    req.onsuccess = () => {
      const tx = req.result.transaction("manifests", "readwrite");
      tx.objectStore("manifests").put({ fileId: "file", chunks: ["c1", "c2"], size: 2 * 1_048_576, fileKey: "k" });
      tx.oncomplete = () => { req.result.close(); resolve(); };
    };
  });
}

/** A real mesh whose peers answer chunk asks from what they hold. */
function makeMesh() {
  const mesh = new StandaloneSwarmMesh() as unknown as Any;
  const asks: string[] = [];
  const connect = (peerId: string, holds: string[], answer = true) => {
    mesh.connections.set(peerId, {
      open: true, peer: peerId,
      send: (raw: string) => {
        const m = JSON.parse(raw);
        if (m.type !== "chunk-request") return;
        asks.push(`${peerId}:${m.chunkRef}`);
        const found = holds.includes(m.chunkRef);
        const reply = { type: "chunk-response", requestId: m.requestId, found, from: peerId, chunk: found ? { ref: m.chunkRef } : undefined };
        if (answer) queueMicrotask(() => mesh.resolveAssetRequest(reply));
      },
    });
  };
  const file = async () => (await mesh.getFileTransferList())[0];
  return { mesh, asks, connect, file };
}

describe("unfinished files are taken up again", () => {
  beforeEach(async () => { localStorage.clear(); await resetDb(); });

  it("finishes a file left over from an earlier visit, even one that had run out of retries", async () => {
    localStorage.setItem("swarm-exhausted-retries", JSON.stringify(["file"]));
    const { mesh, connect, file } = makeMesh();
    expect((await file()).waitingFor).toBe("offline");
    connect("holder", ["c1", "c2"]);
    await mesh.resumeUnfinishedFiles();
    expect((await file()).percent).toBe(100);
    expect(localStorage.getItem("swarm-exhausted-retries")).toBe("[]");
  });

  it("asks a peer without the file once, then asks a newcomer straight away", async () => {
    const { mesh, asks, connect, file } = makeMesh();
    connect("empty", []);
    await mesh.resumeUnfinishedFiles();
    expect((await file()).waitingFor).toBe("no-source");
    const before = asks.length;
    mesh.lastResumeScanAt = 0;
    await mesh.resumeUnfinishedFiles();
    expect(asks.length).toBe(before);

    connect("holder", ["c1", "c2"]);
    await mesh.resumeUnfinishedFiles();
    expect((await file()).percent).toBe(100);
  });

  it("asks the same peer again after a few minutes", async () => {
    const { mesh, connect, file } = makeMesh();
    connect("empty", []);
    await mesh.resumeUnfinishedFiles();
    const later = Date.now() + 5 * 60_000 + 1;
    const clock = vi.spyOn(Date, "now").mockReturnValue(later);
    expect((await file()).waitingFor).toBe("soon");
    clock.mockRestore();
  });

  it("leaves paused files and files kept on the member's own server alone", async () => {
    const { mesh, asks, connect, file } = makeMesh();
    connect("holder", ["c1", "c2"]);
    mesh.setFilePref("file", "paused", true);
    await mesh.resumeUnfinishedFiles();
    expect(asks).toEqual([]);

    const db: IDBDatabase = await mesh.openDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction("personalServerSync", "readwrite");
      tx.objectStore("personalServerSync").put({ id: "s", manifestId: "file", status: "complete" });
      tx.oncomplete = () => { db.close(); resolve(); };
    });
    mesh.setFilePref("file", "paused", false);
    await vi.waitFor(() => expect(mesh.resumingFiles).toBe(false));
    expect(asks).toEqual([]);
    expect((await file()).waitingFor).toBe("on-server");
  });

  it("starts a file again when its owner takes it off pause", async () => {
    const { mesh, connect, file } = makeMesh();
    connect("holder", ["c1", "c2"]);
    mesh.setFilePref("file", "paused", true);
    mesh.setFilePref("file", "paused", false);
    await vi.waitFor(async () => expect((await file()).percent).toBe(100));
  });

  it("keeps a piece that arrives after the ask timed out, and nothing it didn't ask for", async () => {
    const { mesh, file } = makeMesh();
    mesh.lateChunkAsks.set("slow", "c1");
    mesh.resolveAssetRequest({ type: "chunk-response", requestId: "stranger", found: true, chunk: { ref: "c2" }, from: "x" });
    mesh.resolveAssetRequest({ type: "chunk-response", requestId: "slow", found: true, chunk: { ref: "c1" }, from: "x" });
    await vi.waitFor(async () => expect((await file()).receivedChunks).toBe(1));
  });
});
