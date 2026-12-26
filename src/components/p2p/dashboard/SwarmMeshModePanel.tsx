/**
 * SWARM Mesh Mode Panel
 * Wired to the new StandaloneSwarmMesh for auto-connect, library exchange, and content serving.
 */

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Pickaxe, UserPlus, ShieldOff, ChevronDown, Eye } from "lucide-react";
import { toast } from "sonner";
import { useState, useEffect, useMemo } from "react";
import { useP2PContext } from "@/contexts/P2PContext";
import { useMeshMining } from "@/hooks/useMeshMining";
import { useMinedSwarm } from "@/hooks/useMinedSwarm";
import { BlockUserModal } from "./BlockUserModal";
import { getSwarmMeshStandalone, type SwarmPhase, type SwarmPeer, type LibraryPeer } from "@/lib/p2p/swarmMesh.standalone";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { getMyContentOnly, setMyContentOnly } from "@/lib/feed";
import { getShyMode, setShyMode } from "@/lib/p2p/entityVoice";

interface SwarmMeshModePanelProps {
  meshStats?: unknown;
  isOnline: boolean;
  onGoOffline: () => void;
  onBlockNode: () => void;
  onConnectToPeer: (peerId: string) => void;
}

export function SwarmMeshModePanel({
  isOnline,
  onGoOffline,
  onBlockNode,
  onConnectToPeer,
}: SwarmMeshModePanelProps) {
  const mesh = getSwarmMeshStandalone();
  // Blocks made from the Connection Library and top nav live in the P2P
  // blocklist; blocks made here live in the standalone mesh. Show and undo both
  // so the "blocked node" notification always lands on a working list.
  const { blocklist, unblockPeer: unblockListedPeer } = useP2PContext();

  const [isMining, setIsMining] = useState<boolean>(() => mesh.getToggles().mining);
  const [manualPeerId, setManualPeerId] = useState("");
  const mining = useMeshMining();
  const { mined } = useMinedSwarm();
  const miningStats = mining.stats;
  const [blockUserModalOpen, setBlockUserModalOpen] = useState(false);

  // SwarmMesh state
  const [phase, setPhase] = useState<SwarmPhase>(() => mesh.getPhase());
  const [peers, setPeers] = useState<SwarmPeer[]>([]);
  const [library, setLibrary] = useState<LibraryPeer[]>([]);
  const [meshBlocked, setBlocked] = useState<string[]>(() => mesh.getBlockedPeers());
  const blocked = useMemo(
    () => Array.from(new Set([...meshBlocked, ...blocklist.map((entry) => entry.peerId)])),
    [meshBlocked, blocklist],
  );
  const [alert, setAlert] = useState<{ msg: string; level: string } | null>(null);
  const [myContentOnly, setMyContentOnlyState] = useState(() => getMyContentOnly());
  useEffect(() => {
    const follow = () => setMyContentOnlyState(getMyContentOnly());
    window.addEventListener('network-content-toggle', follow);
    return () => window.removeEventListener('network-content-toggle', follow);
  }, []);
  const [shyNode, setShyNode] = useState(() => getShyMode());

  useEffect(() => {
    const unsubs = [
      mesh.onPhaseChange(setPhase),
      mesh.onPeersChange(setPeers),
      mesh.onLibraryChange(setLibrary),
      mesh.onToggleChange((toggles) => setIsMining(toggles.mining)),
      // Mesh alerts ("Dialing…", "Connected to Swarm Mesh (3 peers)",
      // "Reconnecting in 5s…", re-seeds) fire for every peer and retry, so they
      // show as a status line in this panel instead of toasts. Only a hard
      // failure pops a toast, in one slot that replaces itself.
      mesh.onAlert((msg, level) => {
        setAlert({ msg, level });
        if (level === 'error') toast.error(msg, { id: 'swarm-mesh-alert' });
      }),
    ];
    setBlocked(mesh.getBlockedPeers());
    setIsMining(mesh.getToggles().mining);
    return () => unsubs.forEach(u => u());
  }, [mesh]);

  const connectedIds = new Set(peers.map(p => p.peerId));

  const handleToggleMining = () => {
    const next = !isMining;
    mesh.setToggle('mining', next);
  };

  const handleConnectManual = () => {
    if (!manualPeerId.trim()) { toast.error("Enter a Peer ID"); return; }
    // The dashboard routes this through the persistent manual connect
    // coordinator; dialing the mesh here as well would double-dial.
    onConnectToPeer(manualPeerId.trim());
    setManualPeerId("");
  };

  const handleBlockUser = (peerId: string) => {
    mesh.blockPeer(peerId);
    setBlocked(mesh.getBlockedPeers());
    onBlockNode();
  };

  const handleRemoveFromLibrary = (peerId: string) => {
    mesh.removeFromLibrary(peerId);
  };

  const handleUnblock = (peerId: string) => {
    mesh.unblockPeer(peerId);
    unblockListedPeer(peerId);
    setBlocked(mesh.getBlockedPeers());
  };

  return (
    <div className="space-y-4">
      {/* Identity */}
      <Card className="border-foreground/10">
        <CardContent className="pt-5 space-y-1">
          <Label className="text-xs text-muted-foreground">Your Peer ID</Label>
          <code className="block text-xs font-mono bg-muted/50 rounded px-2 py-1.5 select-all break-all">
            {mesh.getPeerId()}
          </code>
          <p className="text-[10px] text-muted-foreground">Share this with others so they can connect to you</p>
        </CardContent>
      </Card>

      {/* Connection Alert */}
      {alert && phase === 'online' && peers.length === 0 && alert.level === 'warn' ? (
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-sm text-amber-400/80">
          {alert.msg}
        </div>
      ) : alert ? (
        <p className="px-1 text-xs text-muted-foreground" aria-live="polite" data-testid="swarm-mesh-status">
          {alert.msg}
        </p>
      ) : null}

      {/* Mining */}
      <Card className="border-primary/20">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center justify-between text-sm">
            <span className="flex items-center gap-2">
              <Pickaxe className="h-4 w-4 text-primary" />
              Mining
            </span>
            <Button onClick={handleToggleMining} variant={isMining ? "secondary" : "default"} size="sm">
              {isMining ? "Pause" : "Start"}
            </Button>
          </CardTitle>
        </CardHeader>
        {isMining && (
          <CardContent className="pt-0">
            <div className="rounded-lg border border-primary/20 bg-primary/5 p-3">
              <div className="flex items-center gap-2 mb-2">
                <Pickaxe className={`h-3.5 w-3.5 ${mining.active ? "text-primary animate-pulse" : "text-muted-foreground"}`} />
                <span className={`text-xs font-medium ${mining.active ? "text-primary" : "text-muted-foreground"}`}>
                  {mining.active ? "CREATOR Mining Active" : "Waiting for a peer to mine with"}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-muted-foreground">Confirmed Blocks</div>
                  <div className="font-bold">{miningStats?.confirmedBlocks ?? 0}</div>
                  <div className="text-primary">
                    {mined ? `+${mined.net.toLocaleString(undefined, { maximumFractionDigits: 2 })} SWARM earned` : "…"}
                  </div>
                </div>
                <div>
                  <div className="text-muted-foreground">Pending / Relayed</div>
                  <div className="font-bold">{miningStats?.pendingBlocks ?? 0} / {miningStats?.blocksRelayed ?? 0}</div>
                  <div className="text-muted-foreground">Awaiting consensus</div>
                </div>
              </div>
            </div>
          </CardContent>
        )}
      </Card>

      {/* My Content Only toggle — ON (right) = only your own posts */}
      <Card className="border-foreground/10">
        <CardContent className="pt-5">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5 pr-4">
              <Label htmlFor="my-content-only-swarm" className="flex items-center gap-1.5">
                <Eye className="h-3.5 w-3.5 text-primary" />
                My Content Only
              </Label>
              <p className="text-xs text-muted-foreground">
                On = your feed shows only posts you made or signed. Off = posts synced from peers show too.
              </p>
            </div>
            <Switch
              id="my-content-only-swarm"
              checked={myContentOnly}
              onCheckedChange={(v) => {
                setMyContentOnlyState(v);
                setMyContentOnly(v);
              }}
            />
          </div>
        </CardContent>
      </Card>

      {/* Shy Node toggle */}
      <Card className="border-foreground/10">
        <CardContent className="pt-5">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5 pr-4">
              <Label htmlFor="shy-node-swarm" className="flex items-center gap-1.5">
                🧠 Shy Node
              </Label>
              <p className="text-xs text-muted-foreground">
                Infinity won't comment on your posts or learn from what you write. No trust penalty — your node still participates fully in the mesh.
              </p>
            </div>
            <Switch
              id="shy-node-swarm"
              checked={shyNode}
              onCheckedChange={(v) => {
                setShyNode(v);
                setShyMode(v);
              }}
            />
          </div>
        </CardContent>
      </Card>

      <Card className="border-foreground/10">
        <CardContent className="pt-5 space-y-2">
          <Label htmlFor="manual-peer-swarm">Connect to User (Network ID)</Label>
          <p className="text-xs text-muted-foreground">
            Enter a Node ID or Peer ID — the mesh auto-detects and connects
          </p>
          <div className="flex gap-2">
            <Input
              id="manual-peer-swarm"
              placeholder="peer-xxx or Node ID..."
              value={manualPeerId}
              onChange={(e) => setManualPeerId(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleConnectManual(); }}
            />
            <Button onClick={handleConnectManual} variant="secondary">
              <UserPlus className="mr-2 h-4 w-4" />
              Connect
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Connected peers count badge */}
      {peers.length > 0 && (
        <div className="text-xs text-muted-foreground px-1">
          <span className="text-emerald-400 font-medium">{peers.length}</span> peer{peers.length !== 1 ? 's' : ''} connected via SWARM Mesh
        </div>
      )}

      {/* Blocked Peers */}
      {blocked.length > 0 && (
        <Collapsible id="blocked-nodes" className="scroll-mt-24" defaultOpen={typeof window !== "undefined" && window.location.hash === "#blocked-nodes"}>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="w-full justify-between text-xs text-destructive/60 hover:text-destructive">
              <span>Blocked ({blocked.length})</span>
              <ChevronDown className="h-3.5 w-3.5" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-1 space-y-1">
            {blocked.map(id => (
              <div key={id} className="flex items-center justify-between rounded-md border border-destructive/10 px-2 py-1.5 text-xs">
                <code className="font-mono truncate">{id}</code>
                <Button variant="ghost" size="sm" onClick={() => handleUnblock(id)}>
                  <ShieldOff className="h-3 w-3" />
                </Button>
              </div>
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}

      <BlockUserModal
        open={blockUserModalOpen}
        onOpenChange={setBlockUserModalOpen}
        onBlock={handleBlockUser}
      />
    </div>
  );
}
