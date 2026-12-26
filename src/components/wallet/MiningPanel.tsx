import { useState, useEffect } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  Activity, Heart, Blocks, Radio, Users, Clock, Wifi, WifiOff,
  CheckCircle2, AlertTriangle, Zap, Leaf, Shield, Timer, PlugZap
} from "lucide-react";
import { useP2PContext } from "@/contexts/P2PContext";
import type { MiningStats } from "@/lib/p2p/swarmMesh.standalone";
import { REWARD_MATURITY_BLOCKS } from "@/lib/blockchain/issuance";
import { meshWorkUnits, serviceUnits } from "@/lib/mining/miningSummary";
import { useMeshMining } from "@/hooks/useMeshMining";
import { useMinedSwarm } from "@/hooks/useMinedSwarm";
import { formatDistanceToNow } from "date-fns";
import { MintMeMiningCard } from "./MintMeMiningCard";

const EMPTY_STATS: MiningStats = {
  blocksMinedTotal: 0, blocksRelayed: 0, peersDiscovered: 0,
  heartbeatsSent: 0, heartbeatsReceived: 0, chunksServed: 0,
  acksReceived: 0, lastBlockMinedAt: null, lastHeartbeatAt: null,
  confirmedBlocks: 0, pendingBlocks: 0, hollowBlocks: 0, confirmedHollowBlocks: 0,
  lastConfirmedAt: null, contentMultiplier: 1.0, seedingActive: false,
  chunksServedSinceLastBlock: 0, blockHeight: 0, consensusFailures: 0,
  transactionsProcessed: 0, spaceHosted: 0,
};

/** Must match MINING_INTERVAL in swarmMesh.standalone. */
const BLOCK_INTERVAL_S = 15;

const fmt = (amount: number) => amount.toLocaleString(undefined, { maximumFractionDigits: 2 });

export function MiningPanel() {
  const { stats: p2pStats, getActivePeerConnections } = useP2PContext();
  const { mined, blocker, progress, nextReward } = useMinedSwarm();

  // Same source as the Node Dashboard mining card.
  const mining = useMeshMining();
  const miningStats = mining.stats ?? EMPTY_STATS;
  const meshPeers = mining.peers;
  const isConnected = mining.active;
  const [countdown, setCountdown] = useState(BLOCK_INTERVAL_S);

  useEffect(() => {
    if (!isConnected) return;
    const anchor = miningStats.lastBlockMinedAt ?? Date.now();
    const tick = () => {
      const elapsed = Math.floor((Date.now() - anchor) / 1000);
      setCountdown(Math.max(0, BLOCK_INTERVAL_S - (elapsed % BLOCK_INTERVAL_S)));
    };
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [isConnected, miningStats.lastBlockMinedAt]);

  if (!isConnected) {
    return (
      <Card className="border-border/50 bg-card/50 backdrop-blur-xl">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Activity className="h-5 w-5 text-muted-foreground" />
              CREATOR Mining
            </CardTitle>
            <Badge variant="outline" className="border-destructive/50 text-destructive gap-1">
              <WifiOff className="h-3 w-3" /> {mining.enabled ? "Offline" : "Paused"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col items-center justify-center py-8 text-center space-y-4">
            <div className="rounded-full bg-muted/50 p-4">
              <PlugZap className="h-8 w-8 text-muted-foreground" />
            </div>
            <div className="space-y-2">
              <h3 className="text-lg font-semibold text-foreground">
                {mining.enabled ? "Not Mining" : "Mining Paused"}
              </h3>
              <p className="text-sm text-muted-foreground max-w-xs">
                {mining.enabled
                  ? "Mining requires an active SWARM Mesh connection with peers. No blocks are produced, no rewards are earned while offline."
                  : "Mining is paused on the Node Dashboard. Start it there to resume producing blocks."}
              </p>
            </div>
            <div className="rounded-lg bg-muted/50 border border-border/30 p-3 text-xs text-muted-foreground w-full">
              <span className="font-medium text-foreground">How CREATOR mining works:</span>{" "}
              Connect to the mesh → produce blocks → peers vote to confirm → earn SWARM tokens.
              Content activity (seeding files) makes your blocks full instead of hollow.
            </div>
          </div>

          <div className="rounded-lg border border-border/30 bg-muted/20 p-3 text-xs text-muted-foreground">
            Historical mining details are hidden while offline to avoid stale/fake activity displays.
          </div>
        </CardContent>
      </Card>
    );
  }

  // ═══════════════════════════════════════════════════════════════════
  // ONLINE STATE — Real live mining dashboard
  // ═══════════════════════════════════════════════════════════════════

  // Mesh counters are activity. SWARM figures come only from the shared chain,
  // the same ledger the wallet's assets read.
  const meshWork = meshWorkUnits(miningStats);
  const networkService = serviceUnits(miningStats);

  // Network health score (0-100)
  const healthScore = Math.min(100, Math.round(
    (meshPeers * 15) +
    (miningStats.heartbeatsReceived > 0 ? 20 : 0) +
    (miningStats.blocksRelayed > 0 ? 15 : 0) +
    (miningStats.acksReceived > 0 ? 10 : 0) +
    (miningStats.peersDiscovered > 0 ? 10 : 0) +
    (miningStats.confirmedBlocks > 0 ? 15 : 0) +
    (!miningStats.seedingActive ? 0 : 15)
  ));

  // Consensus health: only show real data, not 100% for 0 attempts
  const totalAttempted = miningStats.confirmedBlocks + miningStats.consensusFailures;
  const consensusHealth = totalAttempted > 0
    ? Math.round((miningStats.confirmedBlocks / totalAttempted) * 100)
    : null; // null = no data yet, don't fake 100%

  const lastBlock = mined?.last ?? null;

  return (
    <div className="space-y-4">
    <Card className="border-border/50 bg-card/50 backdrop-blur-xl">
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-primary" />
            CREATOR Mining
          </CardTitle>
          <Badge variant="outline" className="border-emerald-500/50 text-emerald-400 gap-1">
            <Wifi className="h-3 w-3" /> Active
          </Badge>
        </div>
        <CardDescription>
          You're strengthening the network. Blocks require mesh consensus & content proof before earning.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {blocker && (
          <div role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 flex items-center gap-2 text-sm text-muted-foreground">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
            {blocker === "wallet-locked"
              ? "Your wallet is locked, so this device can't sign blocks and earns no SWARM. Unlock it to mine."
              : `This device is still catching up with the shared chain${progress ? ` (${progress.have.toLocaleString()} of ${progress.total.toLocaleString()} blocks)` : ""}, so it can't earn SWARM yet. Stay connected to a peer until it has.`}
          </div>
        )}

        {/* Block Height & Last Confirmed */}
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-4">
          <div className="flex items-center justify-between mb-1">
            <span className="text-sm font-medium flex items-center gap-1.5">
              <Blocks className="h-4 w-4 text-primary" /> Block Height
            </span>
            <span className="text-2xl font-bold text-primary font-mono">
              #{miningStats.blockHeight}
            </span>
          </div>

          {/* Last Block — timestamp + reward */}
          <div className="mt-2 rounded-md bg-background/50 border border-border/30 p-2.5 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground flex items-center gap-1">
                <CheckCircle2 className="h-3 w-3 text-emerald-400" /> Last Block Reward
              </span>
              {lastBlock && (
                <span className="text-xs font-bold text-emerald-400">
                  +{fmt(lastBlock.amount)} SWARM
                </span>
              )}
            </div>
            <div className="text-xs text-muted-foreground">
              {lastBlock
                ? <>
                    <span>{new Date(lastBlock.timestamp).toLocaleString()}</span>
                    <span className="mx-1">·</span>
                    <span>{formatDistanceToNow(new Date(lastBlock.timestamp), { addSuffix: true })}</span>
                    <span className="mx-1">·</span>
                    <span>{lastBlock.hollow ? 'Hollow (50%)' : 'Full block'}</span>
                  </>
                : 'None of your blocks is on the shared chain yet'
              }
            </div>
          </div>

          {/* Next Block Prediction */}
          <div className="mt-2 rounded-md bg-background/50 border border-border/30 p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground flex items-center gap-1">
                <Timer className="h-3 w-3 text-amber-400" /> Next Block
              </span>
              <span className="text-xs font-bold font-mono text-amber-400">
                ~{countdown}s
              </span>
            </div>
            <div className="mt-1">
              <Progress value={((BLOCK_INTERVAL_S - countdown) / BLOCK_INTERVAL_S) * 100} className="h-1" />
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              Pays if yours is the block that lands: {miningStats.seedingActive
                ? `${fmt(nextReward.full)} SWARM (full block)`
                : `${fmt(nextReward.hollow)} SWARM (hollow)`
              }
            </div>
          </div>
        </div>

        {/* Network Health */}
        <div className="rounded-lg border border-border/50 bg-muted/30 p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium flex items-center gap-1.5">
              <Heart className="h-4 w-4 text-primary" /> Network Health
            </span>
            <span className="text-lg font-bold text-primary">{healthScore}%</span>
          </div>
          <Progress value={healthScore} className="h-2" />
          <div className="flex justify-between mt-2 text-xs text-muted-foreground">
            <span>{meshPeers} peer{meshPeers !== 1 ? 's' : ''} connected</span>
            <span>
              {miningStats.lastHeartbeatAt
                ? `Last pulse ${formatDistanceToNow(miningStats.lastHeartbeatAt, { addSuffix: true })}`
                : 'No pulses yet'
              }
            </span>
          </div>
        </div>

        {/* CREATOR Proof Stats */}
        <div className="grid gap-3 sm:grid-cols-2">
          <StatCard
            icon={<CheckCircle2 className="h-4 w-4 text-emerald-400" />}
            label="Confirmed Blocks"
            value={miningStats.confirmedBlocks}
            sub={miningStats.pendingBlocks > 0 ? `${miningStats.pendingBlocks} pending consensus` : 'All blocks settled'}
            highlight
          />
          <StatCard
            icon={<Shield className="h-4 w-4 text-primary" />}
            label="Consensus Health"
            value={consensusHealth !== null ? `${consensusHealth}%` : '—'}
            sub={totalAttempted > 0
              ? `${miningStats.consensusFailures} failed | ${totalAttempted} total`
              : 'No blocks attempted yet'
            }
          />
          <StatCard
            icon={<Zap className="h-4 w-4 text-amber-400" />}
            label="Content Multiplier"
            value={miningStats.seedingActive ? `${miningStats.contentMultiplier.toFixed(1)}x` : '—'}
            sub={miningStats.seedingActive ? 'Actively seeding content' : 'No content activity (hollow blocks)'}
          />
          <StatCard
            icon={<Leaf className="h-4 w-4" />}
            label="Block Quality"
            value={miningStats.blocksMinedTotal > 0
              ? `${miningStats.blocksMinedTotal - miningStats.hollowBlocks} / ${miningStats.blocksMinedTotal}`
              : '—'
            }
            sub={miningStats.blocksMinedTotal > 0
              ? `${miningStats.hollowBlocks} hollow (50% reward once confirmed)`
              : 'No blocks produced yet'
            }
          />
        </div>

        {/* Mesh Activity */}
        <div className="grid gap-3 sm:grid-cols-2">
          <StatCard
            icon={<Radio className="h-4 w-4" />}
            label="Blocks Relayed"
            value={miningStats.blocksRelayed}
            sub="Forwarding peer blocks across mesh"
          />
          <StatCard
            icon={<Users className="h-4 w-4" />}
            label="Peers Discovered"
            value={miningStats.peersDiscovered}
            sub="New nodes found via PEX"
          />
          <StatCard
            icon={<Clock className="h-4 w-4" />}
            label="Heartbeats"
            value={`${miningStats.heartbeatsSent} / ${miningStats.heartbeatsReceived}`}
            sub={`Sent / Received — ${miningStats.acksReceived} mining acks`}
          />
          <StatCard
            icon={<Activity className="h-4 w-4" />}
            label="Chunks Served"
            value={miningStats.chunksServed}
            sub={`${miningStats.chunksServedSinceLastBlock} since last block`}
          />
        </div>

        {/* Pending Blocks Indicator */}
        {miningStats.pendingBlocks > 0 && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
            <div className="text-sm">
              <span className="font-medium text-amber-400">{miningStats.pendingBlocks} block{miningStats.pendingBlocks !== 1 ? 's' : ''}</span>
              <span className="text-muted-foreground"> awaiting mesh consensus (peers must vote)</span>
            </div>
          </div>
        )}

        {/* Earnings */}
        <div className="rounded-lg border border-primary/20 bg-primary/5 p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">Net SWARM Earned</span>
            <span className="text-xl font-bold text-primary">
              {mined ? `${fmt(mined.net)} SWARM` : '…'}
            </span>
          </div>
          <div className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground">
            {!mined ? (
              <span>Reading the shared chain…</span>
            ) : mined.blocks === 0 ? (
              <span>No block you mined is on the shared chain yet, so nothing has been paid.</span>
            ) : (
              <>
                <span>Paid by {mined.blocks.toLocaleString()} block{mined.blocks === 1 ? "" : "s"} you mined on the shared chain.</span>
                {mined.maturing > 0 && (
                  <span>{fmt(mined.maturing)} SWARM of it unlocks once {REWARD_MATURITY_BLOCKS} more blocks are on top of each.</span>
                )}
              </>
            )}
            <span>Mesh work: {meshWork.toLocaleString()} actions and {networkService.toLocaleString()} service units. These keep the mesh healthy but don't pay SWARM.</span>
          </div>
          {mined && mined.pool > 0 && (
            <div className="mt-1 text-xs text-primary/70">
              5% network pool contribution: {fmt(mined.pool)} SWARM
            </div>
          )}
        </div>

        {/* Honest explainer */}
        <div className="text-xs text-muted-foreground">
          <p className="rounded-lg bg-muted/50 border border-border/30 p-3">
            <span className="font-medium text-foreground">CREATOR Proof:</span>{' '}
            SWARM is paid only by blocks you mine that stay on the shared chain. Content activity (seeding/receiving files)
            makes a block full. Hollow blocks (no content activity) earn 50%. 
            <strong className="text-primary"> Honest mining = honest rewards.</strong>
          </p>
        </div>
      </CardContent>
    </Card>
    <MintMeMiningCard connectedPeers={Math.max(meshPeers, p2pStats.connectedPeers, getActivePeerConnections().length)} />
    </div>
  );
}

function StatCard({ icon, label, value, sub, highlight }: {
  icon: React.ReactNode;
  label: string;
  value: number | string;
  sub: string;
  highlight?: boolean;
}) {
  return (
    <div className={`rounded-lg border p-3 ${highlight ? 'border-primary/30 bg-primary/5' : 'border-border/50 bg-muted/30'}`}>
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        {icon} {label}
      </div>
      <div className="mt-1 text-xl font-bold">{value}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>
    </div>
  );
}
