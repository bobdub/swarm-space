import { useCallback, useEffect, useState } from "react";
import { Coins, Eye, HandCoins, Trash2, Route, Users, HardDrive, Download, Weight } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  readMediaCoinContentBlob,
  mediaCoinStage,
  refreshMediaCoinContents,
  useMediaCoinContents,
  type MediaCoinContentSummary,
} from "@/lib/blockchain/mediaCoinContentStore";

import { deliverMediaCoinFile } from "@/lib/blockchain/mediaCoinDownload";
import { averagePace, coinWeight } from "@/lib/blockchain/coinWeight";
import { get } from "@/lib/store";
import type { User } from "@/types";

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function useHollowCoinAvailable(): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let alive = true;
    const check = () => {
      void import("@/lib/blockchain/mediaCoinRuntime")
        .then((m) => m.hasHollowCoin())
        .then((ok) => { if (alive) setAvailable(ok); })
        .catch(() => { if (alive) setAvailable(false); });
    };
    check();
    const events = ["swarm-coin-minted", "blockchain-transaction", "media-coin-content-changed"];
    for (const e of events) window.addEventListener(e, check);
    const t = setInterval(check, 30_000);
    return () => {
      alive = false;
      clearInterval(t);
      for (const e of events) window.removeEventListener(e, check);
    };
  }, []);
  return available;
}

export function MediaCoinsSection() {
  const rows = useMediaCoinContents();
  const hollow = useHollowCoinAvailable();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<{ root: string; blob: Blob; url: string } | null>(null);
  const creatorIds = [...new Set(rows.map((r) => r.creatorId))].sort().join(",");
  useEffect(() => {
    let alive = true;
    void Promise.all(creatorIds.split(",").filter(Boolean).map(async (id) => {
      const user = await get<User>("users", id).catch(() => undefined);
      // Keep the complete identity visible when the device has no profile hint.
      return [id, user?.username ? `@${user.username} · ${id}` : id] as const;
    })).then((entries) => { if (alive) setNames(Object.fromEntries(entries)); });
    return () => { alive = false; };
  }, [creatorIds]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);
  useEffect(() => {
    if (preview && !rows.some((r) => r.merkleRoot === preview.root)) setPreview(null);
  }, [rows, preview]);

  useEffect(() => {
    void refreshMediaCoinContents();
    // Chunk counts of arriving content: refresh at most every 2 s.
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onTransfer = () => {
      if (timer) return;
      timer = setTimeout(() => { timer = null; void refreshMediaCoinContents(); }, 2_000);
    };
    window.addEventListener("media-coin-transfer", onTransfer);
    return () => {
      window.removeEventListener("media-coin-transfer", onTransfer);
      if (timer) clearTimeout(timer);
    };
  }, []);

  const prepare = useCallback(async (row: MediaCoinContentSummary) => {
    setBusy(row.merkleRoot);
    try {
      const blob = await readMediaCoinContentBlob(row.merkleRoot);
      if (!blob) { toast.info("This content is still arriving"); return; }
      setPreview({ root: row.merkleRoot, blob, url: URL.createObjectURL(blob) });
    } catch { toast.error("Couldn't read this content"); }
    finally { setBusy(null); }
  }, []);

  const support = useCallback(async (row: MediaCoinContentSummary) => {
    setBusy(row.merkleRoot);
    try {
      const { supportMediaCoin } = await import("@/lib/blockchain/mediaCoinRuntime");
      const { coinId } = await supportMediaCoin(row.merkleRoot);
      toast.success(`Supported · coin ${coinId.slice(0, 12)}… queued to relay and return here`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't support this coin");
    } finally {
      setBusy(null);
    }
  }, []);

  const deleteSync = useCallback(async (row: MediaCoinContentSummary) => {
    if (confirmDelete !== row.merkleRoot) { setConfirmDelete(row.merkleRoot); return; }
    setConfirmDelete(null);
    setBusy(row.merkleRoot);
    try {
      const { deleteMediaCoinSync } = await import("@/lib/blockchain/mediaCoinRuntime");
      await deleteMediaCoinSync(row.merkleRoot);
      toast.success("Removed · coins carrying this content are now refused here");
    } catch {
      toast.error("Couldn't retire this content");
    } finally {
      setBusy(null);
    }
  }, [confirmDelete]);

  const groups = [...new Set(rows.map((r) => r.creatorId))].map((id) => ({ id, rows: rows.filter((r) => r.creatorId === id) }));
  const pace = averagePace(rows);
  const used = rows.reduce((s, r) => s + r.storedBytes, 0);

  return (
    <div className="space-y-2 border-t border-foreground/10 pt-3" data-testid="media-coins-section">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[0.6rem] uppercase tracking-wider text-foreground/40">
          <Coins className="h-3 w-3 text-amber-400" />
          <span>Media Coins ({rows.length})</span>
        </div>
        {rows.length > 0 && (
          <Badge variant="outline" className="text-[0.55rem] uppercase tracking-widest text-foreground/40 border-foreground/20">
            {formatBytes(used)} stored
          </Badge>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-foreground/30">
          No Media Coin content yet. Posts over 50 MB travel by Media Coin and show here.
        </p>
      ) : (
        <div className="space-y-1 max-h-[32rem] overflow-y-auto pr-1">
          {groups.map((group) => (
            <details key={group.id} className="rounded-md border border-foreground/10" data-testid="media-coin-creator">
              <summary className="cursor-pointer p-2 text-xs break-all">
                {names[group.id] || group.id} <span className="text-muted-foreground">({group.rows.length} files · {group.rows.reduce((n, r) => n + r.coinIds.length, 0)} coins)</span>
              </summary>
              <div className="space-y-2 p-2 pt-0">
          {group.rows.map((row) => {
            const supporters = new Set(row.supporters.map((s) => s.supporterId)).size;
            const rowBusy = busy === row.merkleRoot;
            return (
              <div key={row.merkleRoot} className="rounded-md border border-foreground/10 p-2 space-y-1.5" data-testid="media-coin-row">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="truncate text-xs font-medium" title={row.name}>{row.name}</span>
                  {!row.complete && (
                    <Badge variant="outline" className="text-[0.55rem] border-amber-500/40 text-amber-400">
                      Incoming · {row.chunksHeld}/{row.totalChunks} chunks
                    </Badge>
                  )}
                  {row.createdBySelf && (
                    <Badge variant="outline" className="text-[0.55rem] border-primary/40 text-primary">yours</Badge>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.65rem] text-foreground/50">
                  <span>{formatBytes(row.size)}</span>
                  <span className="inline-flex items-center gap-1" title="Most hops seen"><Route className="h-3 w-3" />{row.hops} hops</span>
                  {row.complete && (
                    <span className="inline-flex items-center gap-1 tabular-nums"
                      title={`Weight: the sealed data (${(row.size / 1e6).toFixed(1)} MB), and up to a fifth more when the coin travels slower than others.${row.travel ? ` It took ${row.travel.pace.toFixed(2)} seconds per MB, averaged over ${row.travel.n} ${row.travel.n === 1 ? "hand-over" : "hand-overs"}.` : " No hand-over has been timed yet."}`}>
                      <Weight className="h-3 w-3" />Weight {coinWeight(row.size, row.travel, pace).toFixed(1)} MB
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1" title="Supporters"><Users className="h-3 w-3" />{supporters} supporters</span>
                  <span className="inline-flex items-center gap-1" title="Storage used here"><HardDrive className="h-3 w-3" />{formatBytes(row.storedBytes)}</span>
                </div>
                <div className="space-y-1 text-[0.65rem] text-muted-foreground">
                  {row.coinIds.map((coinId) => {
                    const carrier = row.carriers?.find((c) => c.coinId === coinId);
                    return <div key={coinId} className="break-all">
                      <span className="font-mono">{coinId}</span> · <strong>{mediaCoinStage(row.complete, carrier)}</strong>
                      {carrier?.returned ? " · returned home" : carrier?.relayedTo ? ` · relayed to ${carrier.relayedTo}` : row.complete ? " · verified, waiting for a peer" : ""}
                      {carrier?.parentCoinId && <div>Support of {carrier.originalCoinId} · parent {carrier.parentCoinId}</div>}
                    </div>;
                  })}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-[0.65rem]" disabled={rowBusy || !row.complete} onClick={() => { if (preview?.root === row.merkleRoot) setPreview(null); else void prepare(row); }}>
                    <Eye className="h-3 w-3" /> {preview?.root === row.merkleRoot ? "Close Preview" : "View Content"}
                  </Button>
                  <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-[0.65rem]"
                    disabled={rowBusy || !row.complete} onClick={() => {
                      if (preview?.root === row.merkleRoot) void deliverMediaCoinFile(preview.blob, row.name).catch(() => toast.error("Couldn't download this file"));
                      else void prepare(row);
                    }}>
                    <Download className="h-3 w-3" /> {preview?.root === row.merkleRoot ? "Download" : "Prepare Download"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-[0.65rem]"
                    disabled={rowBusy || !hollow || !row.complete}
                    title={!hollow ? "You need a hollow coin to support content" : !row.complete ? "Still arriving" : "Engrave into one of your hollow coins and relay"}
                    onClick={() => { void support(row); }}
                  >
                    <HandCoins className="h-3 w-3" /> Support Coin
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-[0.65rem] border-destructive/50 text-destructive hover:bg-destructive/10"
                    disabled={rowBusy}
                    onClick={() => { void deleteSync(row); }}
                    onBlur={() => setConfirmDelete((c) => (c === row.merkleRoot ? null : c))}
                  >
                    <Trash2 className="h-3 w-3" /> {confirmDelete === row.merkleRoot ? "Confirm retirement" : "Retire Content"}
                  </Button>
                </div>
                {confirmDelete === row.merkleRoot && <p className="text-xs text-destructive">Removes this device's file and refuses every future coin carrying the same content. Other people's copies stay intact.</p>}
                {preview?.root === row.merkleRoot && <div className="space-y-2" data-testid="media-coin-preview">
                  {row.mime.startsWith("image/") ? <img src={preview.url} alt={row.name} className="max-h-64 w-full object-contain rounded" />
                    : row.mime.startsWith("video/") ? <video src={preview.url} controls playsInline preload="metadata" className="max-h-64 w-full rounded" />
                    : row.mime.startsWith("audio/") ? <audio src={preview.url} controls preload="metadata" className="w-full" />
                    : <p className="text-xs text-muted-foreground">Preview unavailable for this file type. Download to open it.</p>}
                  <p className="text-xs text-muted-foreground">File ready. Click Download to save it.</p>
                </div>}
              </div>
            );
          })}
              </div>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
