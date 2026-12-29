import { useState, useEffect, useCallback, useSyncExternalStore } from "react";
import { RoomLinkBadge } from "@/components/p2p/RoomLinkBadge";
import { useRoomLinks } from "@/hooks/useRoomLinks";
import { Wifi, WifiOff, Loader2, Copy, AlertTriangle, User, Link2, Share2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { getGlobalCell } from "@/lib/p2p/globalCell";

import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Badge } from "./ui/badge";
import { Progress } from "./ui/progress";
import { useP2PContext } from "@/contexts/P2PContext";
import { useAuth } from "@/hooks/useAuth";
import { getFeatureFlags, setFeatureFlag } from "@/config/featureFlags";
import { getKnownNodeIds, getKnownPeerIds } from "@/lib/p2p/knownPeers";
import { CellNetworkSwitcher } from "./p2p/CellNetworkSwitcher";
import { isValidNetworkId } from "@/lib/p2p/idResolver";
import {
  BootstrapFallbackMonitor,
  BOOTSTRAP_FAILED_EVENT,
  BOOTSTRAP_RECOVERED_EVENT,
} from "@/lib/p2p/bootstrapFallback";
import { getSwarmMeshStandalone, type SwarmPhase } from "@/lib/p2p/swarmMesh.standalone";
import { getStandaloneBuilderMode, type BuilderPhase } from "@/lib/p2p/builderMode.standalone-archived";
import { loadConnectionState } from "@/lib/p2p/connectionState";
import { peerConnectUrl } from "@/lib/p2p/brainInvite";
import { MANUAL_MAX_ATTEMPTS, cancelManualConnect, getManualConnects, isManualConnectActive, manualConnectTarget, requestManualConnect, subscribeManualConnects } from "@/lib/p2p/manualConnect";
import { publicOrigin } from "@/lib/routing/publicOrigin";
import { appLinkOf, inSwarmBrowser } from "@/lib/routing/appLink";
import { useInAnotherTab } from "@/components/OtherTabBanner";
import { InviteLinkToggle } from "@/components/routing/InviteLinkChoice";

function formatBandwidth(bytesUploaded: number, bytesDownloaded: number, uptimeMs: number): string {
  if (!Number.isFinite(uptimeMs) || uptimeMs <= 0) {
    return "—";
  }
  const uptimeSeconds = uptimeMs / 1000;
  if (uptimeSeconds <= 0) {
    return "—";
  }
  const bitsTransferred = (bytesUploaded + bytesDownloaded) * 8;
  const kbps = bitsTransferred / uptimeSeconds / 1000;
  if (kbps <= 0) {
    return "—";
  }
  if (kbps >= 1000) {
    const mbps = kbps / 1000;
    return `${mbps >= 10 ? mbps.toFixed(0) : mbps.toFixed(1)} Mbps`;
  }
  return `${kbps.toFixed(0)} kbps`;
}

function getStatusIcon(isEnabled: boolean, isConnecting: boolean, status: "offline" | "waiting" | "online" | "connecting", swarmPhase: SwarmPhase, builderPhase: BuilderPhase): JSX.Element {
  if (swarmPhase === 'online' || builderPhase === 'online') return <Wifi className="h-5 w-5" />;
  if (swarmPhase === 'connecting' || swarmPhase === 'reconnecting' || builderPhase === 'connecting') return <Loader2 className="h-5 w-5 animate-spin" />;
  if (builderPhase === 'reconnecting' || builderPhase === 'failed') return <WifiOff className="h-5 w-5" />;

  if (!isEnabled && swarmPhase === 'off' && builderPhase === 'off') {
    return <WifiOff className="h-5 w-5" />;
  }
  if (isConnecting || status === "connecting") {
    return <Loader2 className="h-5 w-5 animate-spin" />;
  }
  return <Wifi className="h-5 w-5" />;
}

function getStatusColor(isEnabled: boolean, isConnecting: boolean, status: "offline" | "waiting" | "online" | "connecting", swarmPhase: SwarmPhase, builderPhase: BuilderPhase): string {
  if (swarmPhase === 'online' || builderPhase === 'online') return "text-green-500";
  if (swarmPhase === 'connecting' || swarmPhase === 'reconnecting' || builderPhase === 'connecting') return "text-yellow-500";
  if (builderPhase === 'reconnecting') return "text-amber-500";
  if (swarmPhase === 'failed' || builderPhase === 'failed') return "text-destructive";

  if (!isEnabled && swarmPhase === 'off' && builderPhase === 'off') {
    return "text-muted-foreground";
  }
  if (isConnecting || status === "connecting") return "text-yellow-500";
  if (status === "online") return "text-green-500";
  if (status === "waiting") return "text-blue-500";
  return "text-muted-foreground";
}

/** `showPeers` writes the number of connected peers beside the icon. */
export function P2PStatusIndicator({ showPeers = false }: { showPeers?: boolean }) {
  const {
    isEnabled,
    isConnecting,
    stats,
    enable,
    disable,
    getPeerId,
    connectToPeer,
    disconnectFromPeer,
    controls,
    isPeerBlocked,
    getConnectionHealthSummary,
    getDiscoveredPeers,
    getActivePeerConnections,
    openNodeDashboard,
  } = useP2PContext();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [appLink, setAppLink] = useState(true);
  const [remotePeerId, setRemotePeerId] = useState("");
  const [pendingPeers, setPendingPeers] = useState<Record<string, "connect" | "disconnect">>({});
  const manualConnects = useSyncExternalStore(subscribeManualConnects, getManualConnects);
  const activeManualConnects = [...manualConnects.values()].filter(isManualConnectActive);
  const [flags, setFlags] = useState(getFeatureFlags());
  const peerId = getPeerId();

  // SwarmMesh + BuilderMode integration
  const [swarmPhase, setSwarmPhase] = useState<SwarmPhase>('off');
  const [builderPhase, setBuilderPhase] = useState<BuilderPhase>('off');
  const isRetryingBuilderSignaling = builderPhase === 'reconnecting';
  const inAnotherTab = useInAnotherTab();
  const isModeConnecting = isConnecting
    || swarmPhase === 'connecting'
    || swarmPhase === 'reconnecting'
    || builderPhase === 'connecting';
  const isCancelableConnectionState = isModeConnecting || isRetryingBuilderSignaling;

  useEffect(() => {
    const sm = getSwarmMeshStandalone();
    const bm = getStandaloneBuilderMode();
    const u2 = sm.onPhaseChange(setSwarmPhase);
    const u3 = bm.onPhaseChange(setBuilderPhase);
    return () => { u2(); u3(); };
  }, []);

  // Peers whose direct dial stalled and who are reached over the Gun relay.
  // Shown as "Connected (relay)" so a relay is never presented as a direct link.
  const roomLinks = useRoomLinks();
  const [relayedPeerIds, setRelayedPeerIds] = useState<string[]>([]);
  useEffect(() => {
    const sm = getSwarmMeshStandalone();
    setRelayedPeerIds(sm.getRelayedPeerIds());
    return sm.onRelayChange(setRelayedPeerIds);
  }, []);

  const [bootstrapFailed, setBootstrapFailed] = useState(false);
  const [fallbackId, setFallbackId] = useState("");
  const [fallbackConnecting, setFallbackConnecting] = useState(false);
  const [cellCountdown, setCellCountdown] = useState(0);

  // Tick the cell countdown every second when online with zero peers
  useEffect(() => {
    if (!isEnabled || stats.connectedPeers > 0) {
      setCellCountdown(0);
      return;
    }
    const cell = getGlobalCell();
    if (!cell.isRunning()) return;

    const tick = () => setCellCountdown(cell.getNextBeaconInSeconds());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [isEnabled, stats.connectedPeers, swarmPhase]);

  // Listen for bootstrap fallback events
  useEffect(() => {
    const handleFailed = () => setBootstrapFailed(true);
    const handleRecovered = () => setBootstrapFailed(false);
    window.addEventListener(BOOTSTRAP_FAILED_EVENT, handleFailed);
    window.addEventListener(BOOTSTRAP_RECOVERED_EVENT, handleRecovered);
    return () => {
      window.removeEventListener(BOOTSTRAP_FAILED_EVENT, handleFailed);
      window.removeEventListener(BOOTSTRAP_RECOVERED_EVENT, handleRecovered);
    };
  }, []);

  // Clear fallback when peers connect
  useEffect(() => {
    if (stats.connectedPeers > 0 && bootstrapFailed) {
      setBootstrapFailed(false);
    }
  }, [stats.connectedPeers, bootstrapFailed]);

  // Arm bootstrap fallback monitor whenever SWARM is enabled with zero peers.
  useEffect(() => {
    const connState = loadConnectionState();
    if (!isEnabled || connState.mode !== 'swarm') {
      setBootstrapFailed(false);
      return;
    }

    if (getActivePeerConnections().length > 0) {
      setBootstrapFailed(false);
      return;
    }

    const monitor = new BootstrapFallbackMonitor({
      getPeerCount: () => getActivePeerConnections().length,
      connectPeer: (id) => connectToPeer(id, { manual: true, source: 'bootstrap-fallback' }),
      enable,
      disable,
      isOnline: () => isEnabled,
      attemptedNodes: getKnownPeerIds().length,
      timeoutMs: connState.mode === 'swarm' ? 60_000 : undefined,
    });

    monitor.start();
    return () => {
      monitor.stop();
    };
  }, [isEnabled, getActivePeerConnections, connectToPeer, enable, disable]);

  useEffect(() => {
    const interval = setInterval(() => {
      setFlags(getFeatureFlags());
    }, 500);
    return () => clearInterval(interval);
  }, []);

  const connectionSummary = getConnectionHealthSummary();

  const connectionStrength = connectionSummary.total > 0
    ? connectionSummary.healthy / connectionSummary.total
    : 0;
  const connectionStrengthPercent = Math.round(connectionStrength * 100);
  const handshakeConfidencePercent = Math.round(connectionSummary.handshakeConfidence * 100);
  const connectionStrengthLabel = !isEnabled
    ? "Offline"
    : connectionStrengthPercent >= 80
      ? "Strong"
      : connectionStrengthPercent >= 50
        ? "Fair"
        : connectionStrengthPercent > 0
          ? "Weak"
          : "No peers";

  const connectionFailureRate = stats.connectionAttempts > 0
    ? stats.failedConnectionAttempts / stats.connectionAttempts
    : 0;
  // Only flag "Degraded" when there is an actual connection to degrade.
  // With zero peers the node is simply not connected yet, which the status
  // text already explains; a red badge there reads as an error.
  const hasPeerConnections = stats.connectedPeers > 0 || connectionSummary.total > 0;
  const isMeshDegraded = isEnabled && hasPeerConnections && (
    connectionFailureRate > 0.4 ||
    stats.rendezvousFailureStreak > 0 ||
    (stats.lastBeaconLatencyMs ?? 0) > 10_000 ||
    handshakeConfidencePercent < 40
  );

  const statusText = (() => {
    if (!user) {
      return "Create an account to enable peer-to-peer networking.";
    }
    if (!isEnabled) {
      return "P2P networking is disabled.";
    }
    if (inAnotherTab) {
      return "Swarm is already open in another tab.";
    }
    if (builderPhase === 'failed') {
      return "Signaling is offline. Re-enable networking to retry or configure another endpoint.";
    }
    if (isRetryingBuilderSignaling) {
      return "Signaling is unreachable — retrying in the background.";
    }
    if (isModeConnecting) {
      return "Negotiating with configured signaling endpoints...";
    }
    if (stats.status === "online") {
      if (stats.connectedPeers > 0) {
        const relayNote = relayedPeerIds.length > 0 ? ` Plus ${relayedPeerIds.length} via relay.` : "";
        return `Connected to ${stats.connectedPeers} peer${stats.connectedPeers === 1 ? "" : "s"}.${relayNote}`;
      }
      if (relayedPeerIds.length > 0) {
        return `Connected (relay) to ${relayedPeerIds.length} peer${relayedPeerIds.length === 1 ? "" : "s"}.`;
      }
      return cellCountdown > 0
        ? `Waiting in cell, next announcement in ${cellCountdown}s.`
        : "Online – announcing presence…";
    }
    if (stats.status === "waiting") {
      return "Ready – awaiting rendezvous results.";
    }
    return "Attempting to establish connectivity.";
  })();

  const discoveredPeers = getDiscoveredPeers()
    .slice()
    .sort((a, b) => {
      const aTime = a.lastSeen instanceof Date ? a.lastSeen.getTime() : new Date(a.lastSeen).getTime();
      const bTime = b.lastSeen instanceof Date ? b.lastSeen.getTime() : new Date(b.lastSeen).getTime();
      return (Number.isNaN(bTime) ? 0 : bTime) - (Number.isNaN(aTime) ? 0 : aTime);
    });

  const activeConnections = getActivePeerConnections();
  const connectedPeerIds = new Set(
    activeConnections.map((connection) => connection.peerId),
  );
  const relayedPeerSet = new Set(relayedPeerIds.filter((id) => !connectedPeerIds.has(id)));

  const peersReached = connectedPeerIds.size + relayedPeerSet.size;

  // Live peers: currently connected OR seen within the cell freshness window (75s)
  const LIVE_PEER_WINDOW_MS = 75_000;
  const now = Date.now();
  const livePeers = discoveredPeers.filter((peer) => {
    if (connectedPeerIds.has(peer.peerId) || relayedPeerSet.has(peer.peerId)) return true;
    const seenMs = peer.lastSeen instanceof Date ? peer.lastSeen.getTime() : new Date(peer.lastSeen).getTime();
    if (Number.isNaN(seenMs)) return false;
    return now - seenMs <= LIVE_PEER_WINDOW_MS;
  });

  // Suppress destructive "no nodes" alert while we're still searching/connecting in the cell.
  const isSearchingForCell =
    isModeConnecting ||
    isConnecting ||
    cellCountdown > 0;

  // Show user's own post count (localContent) vs total network content
  const summaryItems = [
    {
      label: "Connected",
      value: relayedPeerSet.size > 0
        ? `${activeConnections.length} + ${relayedPeerSet.size} relay`
        : activeConnections.length.toString(),
    },
    { label: "Discovered", value: discoveredPeers.length.toString() },
    { label: "Your posts", value: stats.localContent.toString() },
    { label: "Network", value: stats.networkContent.toString() },
  ];

  const quickPeers = livePeers.slice(0, 6);

  const setPeerPending = (peerId: string, action: "connect" | "disconnect") => {
    setPendingPeers((current) => ({ ...current, [peerId]: action }));
  };

  const clearPeerPending = (peerId: string) => {
    setPendingPeers((current) => {
      const { [peerId]: _action, ...rest } = current;
      return rest;
    });
  };

  const handleFallbackConnect = useCallback(async () => {
    if (!fallbackId.trim() || !isValidNetworkId(fallbackId)) {
      toast.error("Invalid ID", { description: "Enter a valid 16-char Node ID or peer-xxx Peer ID." });
      return;
    }
    setFallbackConnecting(true);
    try {
      const monitor = new BootstrapFallbackMonitor({
        getPeerCount: () => getActivePeerConnections().length,
        connectPeer: (id) => connectToPeer(id, { manual: true, source: "bootstrap-fallback" }),
        enable,
        disable,
        isOnline: () => isEnabled,
      });
      const result = await monitor.handleManualConnect(fallbackId);
      if (result.success) {
        setFallbackId("");
        setBootstrapFailed(false);
      } else {
        toast.error("Connection failed", { description: result.error ?? "Could not reach peer." });
      }
    } finally {
      setFallbackConnecting(false);
    }
  }, [fallbackId, getActivePeerConnections, connectToPeer, enable, disable, isEnabled]);

  const handleConnectToPeer = () => {
    const input = remotePeerId.trim();
    if (!input) {
      return;
    }

    const target = manualConnectTarget(input);
    if (!target) {
      toast.error("Invalid ID", { description: "Enter a Peer ID (peer-xxx) or Node ID." });
      return;
    }

    if (isPeerBlocked(input) || isPeerBlocked(target)) {
      toast.info("Connection blocked", {
        description: "This peer is currently blocked. Adjust blocks from the dashboard.",
      });
      return;
    }

    if (controls.paused) {
      toast.info("Mesh paused", {
        description: "Resume the mesh to allow new connections.",
      });
      return;
    }

    // Persistent connect: enables networking if needed and keeps knocking
    // every 20 s (up to 8 tries) until the DataChannel opens.
    requestManualConnect(input, { label: input.slice(0, 16), source: "manual" });
    setRemotePeerId("");
  };

  const handleQuickDisconnect = (peerId: string, label: string) => {
    const trimmedPeerId = peerId.trim();
    setPeerPending(peerId, "disconnect");
    // An explicit disconnect must not be undone by a pending manual retry.
    cancelManualConnect(trimmedPeerId);
    disconnectFromPeer(trimmedPeerId);
    clearPeerPending(peerId);
  };

  const formatLastSeen = (date: Date) => {
    try {
      return formatDistanceToNow(date, { addSuffix: true });
    } catch (error) {
      console.warn("[P2PStatusIndicator] Failed to format last seen distance", error);
      return "moments ago";
    }
  };

  const handleViewDashboard = () => {
    openNodeDashboard();
  };

  const handleToggleTransport = () => {
    const currentMode = flags.integratedTransport;
    setFeatureFlag('integratedTransport', !currentMode);
    setFlags(getFeatureFlags());
  };

  const handleToggle = () => {
    if (!user) { navigate("/settings"); return; }

    const sm = getSwarmMeshStandalone();
    const bm = getStandaloneBuilderMode();
    const connState = loadConnectionState();

    if (isEnabled) {
      disable();
      sm.stop();
      bm.stop();
    } else {
      if (connState.mode === 'swarm') {
        void sm.start();
        void enable();
      } else {
        enable();
        void bm.autoStart();
      }
    }
  };

  const handleCopyPeerId = () => {
    if (peerId) {
      navigator.clipboard.writeText(peerId).then(() => {
        toast.success("Peer ID copied to clipboard.");
      });
    }
  };

  // Opening this link only dials our node — it does not open the Brain or a profile.
  const webConnectLink = peerId ? peerConnectUrl(publicOrigin(), peerId) : "";
  const connectLink = webConnectLink && appLink && inSwarmBrowser() ? appLinkOf(webConnectLink) : webConnectLink;
  const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const handleCopyConnectLink = () => {
    if (!connectLink) return;
    navigator.clipboard.writeText(connectLink).then(
      () => toast.success("Connect link copied", { description: "Anyone who opens it connects to your node." }),
      () => toast.error("Could not copy. Select the link to copy it."),
    );
  };

  const handleShareConnectLink = () => {
    if (!connectLink || !canNativeShare) return;
    navigator.share({ title: "Connect to my node", ...(connectLink === webConnectLink ? { url: connectLink } : { text: connectLink }) }).catch(() => { /* dismissed */ });
  };

  const isSwarmMeshMode = flags.swarmMeshMode;
  const networkTitle = isSwarmMeshMode ? "SWARM Mesh" : "P2P Network";
  const transportLabel = flags.integratedTransport ? "Integrated" : "PeerJS";

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size={showPeers ? "sm" : "icon"}
          className="relative gap-2"
          data-testid="p2p-status-trigger"
          title={statusText}
        >
          <div className={getStatusColor(isEnabled, isConnecting, stats.status, swarmPhase, builderPhase)}>
            {getStatusIcon(isEnabled, isConnecting, stats.status, swarmPhase, builderPhase)}
          </div>
          {showPeers && <span>{peersReached} {peersReached === 1 ? "peer" : "peers"}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-96 max-w-[calc(100vw-2rem)] p-0" align="end">
          <div className="space-y-4 p-4 max-h-[min(34rem,calc(100vh-8rem))] overflow-y-auto">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              <h3 className="font-semibold">{networkTitle}</h3>
              {isMeshDegraded && (
                <Badge variant="destructive" className="text-xs flex items-center gap-1">
                  <AlertTriangle className="h-3 w-3" />
                  Degraded
                </Badge>
              )}
            </div>
            <Button
              size="sm"
              variant={!user ? "default" : isEnabled ? "outline" : "default"}
              onClick={handleToggle}
            >
              {isModeConnecting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Cancel
                </>
              ) : isRetryingBuilderSignaling ? (
                <>
                  <WifiOff className="mr-2 h-4 w-4" />
                  Retrying
                </>
              ) : !user ? (
                "Create Account"
              ) : isEnabled ? (
                "Disable"
              ) : (
                "Enable"
              )}
            </Button>
          </div>

          {/* Mode switcher: Main Mesh ⇄ Cell once the user has a cell */}
          <CellNetworkSwitcher />

          <p className="text-xs text-muted-foreground">{statusText}</p>

          {/* Your node (moved above Connection strength) */}
          <div className="rounded-lg border p-3 space-y-2">
            <p className="text-sm font-semibold">Your node</p>
            {peerId ? (
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded bg-muted px-2 py-1 text-xs font-mono">
                  {peerId}
                </code>
                <Button variant="outline" size="icon" className="h-8 w-8" onClick={handleCopyPeerId}>
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Peer ID assigned once P2P is enabled.
              </p>
            )}
            {connectLink && (
              <div className="space-y-1 pt-1">
                <p className="flex items-center gap-1 text-xs font-medium">
                  <Link2 className="h-3.5 w-3.5" />
                  Share connect link
                </p>
                <InviteLinkToggle app={appLink} onChange={setAppLink} />
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    aria-label="Peer connect link"
                    value={connectLink}
                    onFocus={(event) => event.target.select()}
                    className="h-8 min-w-0 flex-1 font-mono text-xs"
                    data-testid="p2p-connect-link"
                  />
                  <Button variant="outline" size="icon" className="h-8 w-8 shrink-0" onClick={handleCopyConnectLink} aria-label="Copy connect link" title="Copy connect link">
                    <Copy className="h-4 w-4" />
                  </Button>
                  {canNativeShare && (
                    <Button variant="outline" size="icon" className="h-8 w-8 shrink-0" onClick={handleShareConnectLink} aria-label="Share connect link" title="Share connect link">
                      <Share2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Share this link to invite your friends
                </p>
              </div>
            )}
          </div>

          <div className="rounded-lg border p-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold">Connection strength</p>
              <Badge variant="outline" className="text-[10px] uppercase">
                {connectionStrengthLabel}
              </Badge>
            </div>
            <Progress
              value={isEnabled ? connectionStrengthPercent : 0}
              className="mt-3 h-2"
              aria-label="Connection strength"
            />
            <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
              <div className="flex items-center justify-between">
                <span>Healthy</span>
                <span className="font-medium text-foreground">{connectionSummary.healthy}/{connectionSummary.total}</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Handshake</span>
                <span className="font-medium text-foreground">{handshakeConfidencePercent}%</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Trust</span>
                <span className="font-medium text-foreground">{Math.round((connectionSummary.avgTrust ?? 0) * 100)}%</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Bandwidth</span>
                <span className="font-medium text-foreground">{formatBandwidth(stats.bytesUploaded, stats.bytesDownloaded, stats.uptimeMs)}</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 rounded-lg border p-3 text-sm">
            {summaryItems.map((item) => (
              <div key={item.label} className="space-y-1">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">{item.label}</p>
                <p className="font-semibold text-foreground">{item.value}</p>
              </div>
            ))}
          </div>

          {/* ── Bootstrap Fallback Alert ──────────────────────────── */}
          {bootstrapFailed && isEnabled && stats.connectedPeers === 0 && discoveredPeers.length === 0 && !isSearchingForCell && (
            <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 space-y-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-destructive shrink-0" />
                <p className="text-sm font-semibold text-destructive">No verified nodes online</p>
              </div>
              <p className="text-xs text-muted-foreground">
                Enter a Node ID or Peer ID to connect manually via the Node Dashboard.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  value={fallbackId}
                  onChange={(e) => setFallbackId(e.target.value)}
                  placeholder="Node ID or peer-xxx"
                  className="font-mono text-xs"
                  onKeyDown={(e) => { if (e.key === "Enter") handleFallbackConnect(); }}
                />
                <Button
                  size="sm"
                  onClick={handleFallbackConnect}
                  disabled={!fallbackId.trim() || fallbackConnecting}
                >
                  {fallbackConnecting ? (
                    <><Loader2 className="h-4 w-4 animate-spin mr-1" />Connecting</>
                  ) : (
                    "Connect"
                  )}
                </Button>
              </div>
            </div>
          )}

          {/* Softer alert when library peers exist but none connected yet */}
          {bootstrapFailed && isEnabled && stats.connectedPeers === 0 && discoveredPeers.length > 0 && (
            <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1">
              <p className="text-sm font-semibold text-foreground">Connecting to known peers…</p>
              <p className="text-xs text-muted-foreground">
                {discoveredPeers.length} peer{discoveredPeers.length === 1 ? '' : 's'} in your contact list.
                Retrying automatically — or tap a peer below to connect manually.
              </p>
            </div>
          )}

          {!(bootstrapFailed && isEnabled && stats.connectedPeers === 0 && discoveredPeers.length === 0 && !isSearchingForCell) && (
          <div className="rounded-lg border p-3 space-y-3">
            <div>
              <p className="text-sm font-semibold">Connect to user</p>
              <p className="text-xs text-muted-foreground">
                Dial a known peer ID to bootstrap a manual mesh link.
              </p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                value={remotePeerId}
                onChange={(event) => setRemotePeerId(event.target.value)}
                placeholder="peer-id-1234"
                className="font-mono text-xs"
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    handleConnectToPeer();
                  }
                }}
              />
              <Button
                size="sm"
                onClick={handleConnectToPeer}
                disabled={!remotePeerId.trim()}
              >
                Connect
              </Button>
            </div>
            {activeManualConnects.length > 0 && (
              <ul className="space-y-1" aria-live="polite">
                {activeManualConnects.map((entry) => (
                  <li key={entry.peerId} className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                    <span className="min-w-0 flex-1 truncate">
                      {entry.phase === "syncing"
                        ? `Connected to ${entry.label}, syncing…`
                        : entry.phase === "starting"
                          ? `Getting ready to dial ${entry.label}…`
                          : `Connecting to ${entry.label}… (try ${entry.attempts} of ${MANUAL_MAX_ATTEMPTS})`}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => cancelManualConnect(entry.peerId)}
                    >
                      Stop
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          )}

          <div className="rounded-lg border p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">Live peers</p>
                <p className="text-xs text-muted-foreground">
                  Peers online in the cell right now.
                </p>
              </div>
              <Badge variant="outline" className="text-[10px] uppercase">
                {livePeers.length}
              </Badge>
            </div>
            {quickPeers.length === 0 ? (
              <p className="text-xs text-muted-foreground">No live peers right now.</p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {quickPeers.map((peer) => {
                  const displayName = peer.profile?.displayName ?? null;
                  const username = peer.profile?.username ?? null;
                  const friendlyLabel = displayName ?? username ?? peer.userId ?? peer.peerId;
                  const lastSeenDate = peer.lastSeen instanceof Date ? peer.lastSeen : new Date(peer.lastSeen);
                  const lastSeenLabel = formatLastSeen(lastSeenDate);
                  const availableCount = peer.availableContent?.size ?? 0;
                  const isConnected = connectedPeerIds.has(peer.peerId);
                  const isRelayed = !isConnected && relayedPeerSet.has(peer.peerId);
                  const pendingAction = pendingPeers[peer.peerId]
                    ?? (!isConnected && isManualConnectActive(manualConnects.get(peer.peerId)) ? "connect" : undefined);
                  const buttonDisabled = Boolean(pendingAction);

                  return (
                    <div
                      key={peer.peerId}
                      className="flex items-start gap-2.5 rounded-md border border-border/40 bg-background/60 p-2"
                    >
                      {/* Avatar / icon */}
                      <div className="shrink-0 mt-0.5">
                        {peer.profile?.avatarRef ? (
                          <img
                            src={peer.profile.avatarRef}
                            alt=""
                            className="h-8 w-8 rounded-full object-cover border border-border/30"
                          />
                        ) : (
                          <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center border border-border/30">
                            <User className="h-4 w-4 text-muted-foreground" />
                          </div>
                        )}
                      </div>

                      {/* Info */}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="text-sm font-semibold truncate" title={friendlyLabel}>
                            {friendlyLabel}
                          </p>
                          {username && displayName && (
                            <span className="text-[11px] text-muted-foreground truncate">@{username}</span>
                          )}
                        </div>
                        <code className="block text-[10px] font-mono text-muted-foreground truncate" title={peer.peerId}>
                          {peer.peerId}
                        </code>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                          <span>{isConnected ? "Connected now" : isRelayed ? "Connected (relay)" : `Seen ${lastSeenLabel}`}</span>
                          <span>·</span>
                          <span>{availableCount} shared</span>
                          <RoomLinkBadge link={roomLinks.get(peer.peerId)} />
                        </div>
                      </div>

                      {/* Action */}
                      <Button
                        size="sm"
                        variant={isConnected ? "outline" : "default"}
                        className="shrink-0 self-center"
                        onClick={() => {
                          if (isConnected) {
                            handleQuickDisconnect(peer.peerId, friendlyLabel);
                          } else {
                            const trimmed = peer.peerId.trim();
                            if (isPeerBlocked(trimmed)) {
                              toast.info("This peer is blocked");
                              return;
                            }
                            requestManualConnect(trimmed, { label: friendlyLabel.slice(0, 24), source: "popover-discovered" });
                          }
                        }}
                        disabled={buttonDisabled}
                      >
                        {pendingAction ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            {pendingAction === "connect" ? "Connecting" : "Disconnecting"}
                          </>
                        ) : isConnected ? (
                          "Disconnect"
                        ) : (
                          "Connect"
                        )}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <Button variant="secondary" className="w-full" onClick={handleViewDashboard}>
            View Node Dashboard
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
