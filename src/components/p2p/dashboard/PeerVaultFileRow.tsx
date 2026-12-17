/**
 * PeerVaultFileRow — one older (torrent-era) file in a peer vault, with the
 * same actions as a Media Coin: View, Download, Support and Burn.
 *
 * Holding is free. Support is the only action that uses one of the user's
 * free mined coins; Burn retires the file to the Burn Vault on this device.
 */
import { useState } from 'react';
import { toast } from 'sonner';
import { Download, Eye, Flame, HandCoins } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { VaultMediaViewerDialog } from './VaultMediaViewerDialog';

export type PeerVaultFileStatus = 'held' | 'yours' | 'queued' | 'coin' | 'pending' | 'archive';

const STATUS_LABEL: Record<PeerVaultFileStatus, string> = {
  held: 'Held',
  yours: 'Yours · held',
  queued: 'Support queued',
  coin: 'On coin',
  pending: 'Pending',
  archive: 'Archive',
};

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export interface PeerVaultFileRowProps {
  peerId: string;
  hash: string;
  name?: string;
  mime?: string;
  size: number;
  fileRef?: string;
  coinId?: string;
  status: PeerVaultFileStatus;
  onChanged: () => void;
}

export function PeerVaultFileRow({ peerId, hash, name, mime, size, fileRef, coinId, status, onChanged }: PeerVaultFileRowProps) {
  const [viewerOpen, setViewerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmBurn, setConfirmBurn] = useState(false);
  const label = name || fileRef || hash;
  const btn = 'h-7 gap-1 px-2 text-[0.65rem]';

  const download = async () => {
    setBusy(true);
    try {
      const { readEntryBytes } = await import('@/lib/blockchain/vaultLookup');
      const bytes = await readEntryBytes(fileRef ?? hash);
      if (!bytes || bytes.byteLength === 0) { toast.info("This file isn't stored on this device"); return; }
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const { deliverMediaCoinFile } = await import('@/lib/blockchain/mediaCoinDownload');
      await deliverMediaCoinFile(new Blob([copy], { type: mime || 'application/octet-stream' }), label);
    } catch {
      toast.error("Couldn't download this file");
    } finally {
      setBusy(false);
    }
  };

  const support = async () => {
    setBusy(true);
    try {
      const { supportVaultFile } = await import('@/lib/blockchain/mediaCoinWrapSweep');
      const { coinId: used } = await supportVaultFile(peerId, hash);
      toast.success(used ? `Supported · engraved on coin ${used.slice(0, 12)}…` : 'Support queued for your next free coin');
      onChanged();
    } catch (err) {
      toast.info(err instanceof Error ? err.message : "Couldn't support this file");
    } finally {
      setBusy(false);
    }
  };

  const burn = async () => {
    if (!confirmBurn) { setConfirmBurn(true); return; }
    setConfirmBurn(false);
    setBusy(true);
    try {
      const { burnVaultContent } = await import('@/lib/blockchain/burnVault');
      const r = await burnVaultContent(peerId, hash);
      toast.success(
        r.burnedCoinId
          ? `Burned · coin ${r.burnedCoinId.slice(0, 12)}… moved to the Burn Vault`
          : r.keptCoinId
            ? 'Burned · its coin still carries other files, so the coin stayed'
            : 'Burned · this device no longer holds or shares this file',
      );
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't burn this file");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded border border-foreground/5 bg-foreground/[0.02] px-2 py-1.5 space-y-1.5" data-testid="peer-vault-file">
      <div className="flex items-center gap-2 min-w-0">
        <span className="text-[0.65rem] font-mono truncate flex-1 text-foreground/70" title={label}>{label}</span>
        <span className="text-[0.5rem] uppercase tracking-widest text-foreground/60 border border-foreground/20 rounded px-1 py-[1px] shrink-0" data-testid="peer-vault-file-status">
          {STATUS_LABEL[status]}
        </span>
        <span className="text-[0.55rem] text-foreground/40 shrink-0 tabular-nums">{formatBytes(size)}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button type="button" size="sm" variant="outline" className={btn} disabled={busy} onClick={() => setViewerOpen(true)}>
          <Eye className="h-3 w-3" /> View
        </Button>
        <Button type="button" size="sm" variant="outline" className={btn} disabled={busy} onClick={() => { void download(); }}>
          <Download className="h-3 w-3" /> Download
        </Button>
        {status === 'held' && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={btn}
            disabled={busy}
            title="Uses one of your free mined SWARM coins. Holding stays free."
            onClick={() => { void support(); }}
          >
            <HandCoins className="h-3 w-3" /> Support
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={`${btn} border-destructive/50 text-destructive hover:bg-destructive/10`}
          disabled={busy}
          onClick={() => { void burn(); }}
          onBlur={() => setConfirmBurn(false)}
        >
          <Flame className="h-3 w-3" /> {confirmBurn ? 'Confirm burn' : 'Burn'}
        </Button>
      </div>
      {confirmBurn && (
        <p className="text-[0.65rem] text-destructive">
          Removes this device's copy and refuses the file from now on.
          {coinId ? ' If it is the only file on its coin, that coin moves to the Burn Vault for good.' : ' No coin is used or moved.'}
          {' '}Other people's copies stay intact.
        </p>
      )}
      {viewerOpen && (
        <VaultMediaViewerDialog
          open={viewerOpen}
          onOpenChange={setViewerOpen}
          hash={hash}
          entry={{ coinId, length: size, mime, ref: fileRef, name }}
        />
      )}
    </div>
  );
}
