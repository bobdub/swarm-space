import { useEffect, useState, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Pickaxe } from "lucide-react";
import { getMintMeBridgeUrl, getMintMeMinerEnabled, onMintMeMinerEnabledChange, setMintMeMinerEnabled } from "@/lib/mining/mintmeMinerPreference";
import { getSharedMintMeBridgeUrl, onSharedMintMeBridgeChange } from "@/lib/mining/mintmeSharedBridge";
import { getMintMeMiner, type MinerSnapshot } from "@/lib/blockchain/mintmeMiner/miner";
import { MINTME_POOL_LOW_DIFF } from "@/lib/blockchain/mintmeMiner/stratum";
import { MINTME_PAYOUT_THRESHOLD, MINTME_PAYOUT_PERCENT } from "@/lib/blockchain/mintmeMiner/payoutPolicy";
import { INFINITY_VAULTS, infinityVaultEvmAddress } from "@/lib/blockchain/infinity/vaults";

export const MINTME_TOGGLE_OFF_MESSAGE = "Connect to a peer who shares their MintMe mining, or attach a personal server in Settings → Storage → Personal Servers.";

export function MintMeMiningCard({ connectedPeers }: { connectedPeers: number }) {
  const [enabled, setEnabled] = useState(getMintMeMinerEnabled());
  const [snap, setSnap] = useState<MinerSnapshot>(getMintMeMiner().snapshot);

  useEffect(() => onMintMeMinerEnabledChange(setEnabled), []);
  useEffect(() => getMintMeMiner().subscribe(setSnap), []);
  const shared = useSyncExternalStore(onSharedMintMeBridgeChange, getSharedMintMeBridgeUrl);
  const own = getMintMeBridgeUrl();
  const toggle = <Switch aria-label="MintMe Miner" checked={enabled} onCheckedChange={setMintMeMinerEnabled} />;
  const route = own
    ? "Mines through your personal server."
    : shared ? `Mines through ${new URL(shared).host}, shared by a connected peer.` : null;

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
        <CardDescription>MintMe community mining · {MINTME_POOL_LOW_DIFF} · target difficulty 12,500</CardDescription>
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
          <div className="font-medium">Community payout</div>
          <Row label="Pool threshold" value={`${MINTME_PAYOUT_THRESHOLD} MINTME`} />
          <Row label="Community retains" value={`${MINTME_PAYOUT_PERCENT.community}%`} />
          <Row label="Connected network peers" value={`${MINTME_PAYOUT_PERCENT.peers}% · equal shares`} />
          <Row label="Your mesh connections" value={String(connectedPeers)} />
          <p className="text-xs text-muted-foreground">Infinity holds the community pool. After members have been online together for 30 minutes and agree the pool holds {MINTME_PAYOUT_THRESHOLD}+ MINTME, 95% is shared to each member's SWARM wallet and 5% goes to the market. Infinity breaks ties by checking the pool across the mesh.</p>
          <p className="text-xs text-muted-foreground break-all">Infinity MintMe vault: {infinityVaultEvmAddress(INFINITY_VAULTS.mintme)}</p>
          <p className="text-xs text-muted-foreground">Rewards join your one MINTME balance and can be tipped or sent right away. Your wallet claims them from the MintMe reward contract automatically while unlocked; on-chain release to outside addresses is coming soon.</p>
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
