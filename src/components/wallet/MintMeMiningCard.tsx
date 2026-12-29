import { useEffect, useState, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Pickaxe } from "lucide-react";
import { getMintMeBridgeUrl, getMintMeLocalBridge, getMintMeMinerEnabled, onMintMeMinerEnabledChange, setMintMeMinerEnabled } from "@/lib/mining/mintmeMinerPreference";
import { getSharedMintMeBridge, onSharedMintMeBridgeChange } from "@/lib/mining/mintmeSharedBridge";
import { getMintMeMiner, type MinerSnapshot } from "@/lib/blockchain/mintmeMiner/miner";
import { MINTME_POOL_LOW_DIFF } from "@/lib/blockchain/mintmeMiner/stratum";
import { MINTME_SPLIT_PERCENT } from "@/lib/blockchain/mintmeMiner/miningSplit";
import { INFINITY_VAULTS, infinityVaultEvmAddress } from "@/lib/blockchain/infinity/vaults";

export const MINTME_TOGGLE_OFF_MESSAGE = "Connect to a peer who shares their MintMe mining, or attach a personal server in Settings → Storage → Personal Servers.";

export function MintMeMiningCard({ connectedPeers }: { connectedPeers: number }) {
  const [enabled, setEnabled] = useState(getMintMeMinerEnabled());
  const [snap, setSnap] = useState<MinerSnapshot>(getMintMeMiner().snapshot);

  useEffect(() => onMintMeMinerEnabledChange(setEnabled), []);
  useEffect(() => getMintMeMiner().subscribe(setSnap), []);
  const shared = useSyncExternalStore(onSharedMintMeBridgeChange, getSharedMintMeBridge);
  const local = getMintMeBridgeUrl() ? null : getMintMeLocalBridge();
  const own = getMintMeBridgeUrl() ?? local;
  const toggle = <Switch aria-label="MintMe Miner" checked={enabled} onCheckedChange={setMintMeMinerEnabled} />;
  const route = own
    ? local ? "Mines through the Personal Server on this computer, by way of Swarm Browser." : "Mines through your personal server."
    : shared ? `Mines through ${new URL(shared.url).host}, shared by a connected peer.` : null;

  if (!enabled) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center justify-between gap-2 text-base">
            <span className="flex items-center gap-2"><Pickaxe className="h-4 w-4" /> MintMe Miner</span>
            {route ? toggle : null}
          </CardTitle>
        </CardHeader>
        <CardContent><p className="text-sm text-muted-foreground">{route ? `${route} Turn it on to mine with this device.` : MINTME_TOGGLE_OFF_MESSAGE}</p></CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2"><Pickaxe className="h-4 w-4" /> MintMe Miner</span>
          <span className="flex items-center gap-2">
            <Badge variant={snap.status === "mining" ? "default" : "secondary"}>{snap.status}</Badge>
            {toggle}
          </span>
        </CardTitle>
        <CardDescription>MintMe mining · {MINTME_POOL_LOW_DIFF} · target difficulty 12,500</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {route ? <p className="text-xs text-muted-foreground break-all">{route}</p> : null}
        {snap.message ? <p role="status" className="text-xs text-muted-foreground">{snap.message}</p> : null}
        <div className="grid grid-cols-3 gap-2">
          <Stat label="Hashrate" value={`${snap.hashrate.toFixed(1)} H/s`} />
          <Stat label="Accepted" value={String(snap.accepted)} />
          <Stat label="Rejected" value={String(snap.rejected)} />
        </div>
        <div className="rounded-lg border border-border/50 bg-muted/30 p-3 space-y-1">
          <div className="font-medium">Who gets what this device mines</div>
          {own ? (
            <Row label="You, the server owner" value={`${MINTME_SPLIT_PERCENT.owner + MINTME_SPLIT_PERCENT.peer}%`} />
          ) : (
            <>
              <Row label="Server owner" value={`${MINTME_SPLIT_PERCENT.owner}%`} />
              <Row label="You" value={`${MINTME_SPLIT_PERCENT.peer}%`} />
            </>
          )}
          <Row label="Community pool" value={`${MINTME_SPLIT_PERCENT.community}%`} />
          <Row label="Your mesh connections" value={String(connectedPeers)} />
          {own && !local ? <p className="text-xs text-muted-foreground">When a connected peer mines through your server, you get {MINTME_SPLIT_PERCENT.owner}% of their work and they keep {MINTME_SPLIT_PERCENT.peer}%.</p> : null}
          <p className="text-xs text-muted-foreground">The mining pool pays each share straight to its MintMe address once it reaches the pool's own minimum. Yours arrives in your MINTME balance as a deposit. The community share counts as liquidity in the Market Vault.</p>
          <p className="text-xs text-muted-foreground break-all">Community pool address: {infinityVaultEvmAddress(INFINITY_VAULTS.mintme)}</p>
        </div>
        <Link className="text-xs text-primary underline" to="/settings?tab=storage">Mining connection details</Link>
      </CardContent>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border/50 bg-muted/30 p-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-semibold">{value}</div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-2 text-xs"><span>{label}</span><span className="text-right">{value}</span></div>;
}
