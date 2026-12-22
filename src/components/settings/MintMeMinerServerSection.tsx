import { useEffect, useState } from "react";
import { Pickaxe } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { PersonalServer } from "@/lib/storage/providers/personalServerStore";
import {
  getMintMeMinerEnabled,
  setMintMeMinerEnabled,
  onMintMeMinerEnabledChange,
  getMintMeMinerServerId,
  setMintMeMinerServerId,
  mintMeBridgeUrlForServer,
  getMintMeBridgeOverride,
  setMintMeBridgeOverride,
} from "@/lib/mining/mintmeMinerPreference";
import { getMintMeMiner } from "@/lib/blockchain/mintmeMiner/miner";
import { MINTME_POOL_LOW_DIFF } from "@/lib/blockchain/mintmeMiner/stratum";
import { getColdKeyReceivingAddress } from "@/lib/blockchain/wallets/coldKey";
import { getCurrentUser } from "@/lib/auth";

/** MintMe miner switch. Only rendered when at least one personal server is attached. */
export function MintMeMinerServerSection({ servers }: { servers: PersonalServer[] }) {
  const [enabled, setEnabled] = useState(() => getMintMeMinerEnabled());
  const [serverId, setServerId] = useState(() => getMintMeMinerServerId());
  const [snapshot, setSnapshot] = useState(() => getMintMeMiner().snapshot);
  const [override, setOverride] = useState(() => getMintMeBridgeOverride());
  const [draft, setDraft] = useState(() => getMintMeBridgeOverride() ?? "");
  const [draftError, setDraftError] = useState(false);
  const [payoutAddress, setPayoutAddress] = useState<string | null>(null);
  useEffect(() => onMintMeMinerEnabledChange((on) => { setEnabled(on); setServerId(getMintMeMinerServerId()); setOverride(getMintMeBridgeOverride()); }), []);
  useEffect(() => {
    let active = true;
    const userId = getCurrentUser()?.id;
    if (userId) void getColdKeyReceivingAddress(userId).then((a) => { if (active) setPayoutAddress(a); }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => getMintMeMiner().subscribe(setSnapshot), []);

  const server = servers.find((s) => s.id === serverId) ?? servers[0];
  if (!server) return null;
  const bridge = override ?? mintMeBridgeUrlForServer(server);
  const saveBridge = () => {
    const ok = setMintMeBridgeOverride(draft);
    setDraftError(!ok);
    if (ok) setDraft(getMintMeBridgeOverride() ?? "");
  };
  const status = !enabled
    ? "Miner off"
    : snapshot.message || (snapshot.status === "mining" ? "Mining" : "Getting ready to mine");

  return (
    <div className="mt-4 rounded-xl border border-border/40 bg-background/30 p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-0.5">
          <Label htmlFor="mintme-miner-switch" className="flex items-center gap-1.5">
            <Pickaxe className="h-3.5 w-3.5 text-primary" />
            MintMe Miner
          </Label>
          <p className="text-xs text-muted-foreground">
            Off by default. Mines through a bridge on your personal server. Your choice is saved on this device.
          </p>
        </div>
        <Switch
          id="mintme-miner-switch"
          checked={enabled && !!bridge}
          disabled={!bridge}
          onCheckedChange={(on) => setMintMeMinerEnabled(on)}
        />
      </div>

      {servers.length > 1 ? (
        <div className="mt-3 space-y-1">
          <Label htmlFor="mintme-miner-server" className="text-xs">Server</Label>
          <select
            id="mintme-miner-server"
            className="w-full rounded-md border border-border bg-background px-2 py-1 text-sm"
            value={server.id}
            onChange={(event) => setMintMeMinerServerId(event.target.value)}
          >
            {servers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
      ) : null}

      <div className="mt-3 space-y-1">
        <Label htmlFor="mintme-miner-bridge" className="text-xs">Bridge address (optional)</Label>
        <div className="flex gap-2">
          <Input
            id="mintme-miner-bridge"
            className="h-8 text-xs"
            placeholder={mintMeBridgeUrlForServer(server) ?? "wss://your-server.example:8443/mintme-bridge"}
            value={draft}
            onChange={(event) => { setDraft(event.target.value); setDraftError(false); }}
          />
          <Button type="button" size="sm" variant="secondary" className="h-8" onClick={saveBridge}>Save</Button>
        </div>
        {draftError ? (
          <p role="alert" className="text-xs text-destructive">Use a wss:// address with a host name, such as wss://your-server.example:8443/mintme-bridge.</p>
        ) : (
          <p className="text-xs text-muted-foreground">Fill this in only if the bridge runs on a different port or host than your storage.</p>
        )}
      </div>

      <div className="mt-3 space-y-1 text-xs text-muted-foreground">
        <p className="break-all">Bridge: {bridge ?? "Not available"}</p>
        {!bridge ? (
          <p className="text-amber-400/90">
            This server uses a local or non-HTTPS address, so the miner cannot use it.
            Expose it over public HTTPS, or enter a bridge address above.
          </p>
        ) : null}
        <p role="status">{status}</p>
        <p>Pool: {MINTME_POOL_LOW_DIFF} · difficulty 12,500</p>
        <p className="break-all">Earnings go to: {payoutAddress ?? "your wallet, once you unlock it"}</p>
        <p>Your server needs a WebSocket to pool bridge at the path shown above.</p>
      </div>
    </div>
  );
}
