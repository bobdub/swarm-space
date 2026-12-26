/** Chain Braids — read-only view of Cromo braids formed with peers' chains. */
import { useEffect, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { Dna } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { CROMO_EVENT, getPeerBraids, type PeerBraid } from '@/lib/blockchain/cromo/cromoChainBridge';
import { CROSS_CHAIN_EVENT, getLinkedChains } from '@/lib/blockchain/cromo/crossChainOrigin';
import { CROMO_LINEAGE_EVENT, readCromoLineage, type CromoLineage } from '@/lib/blockchain/cromo/cromoLineage';

const LABEL = { healthy: 'Healthy', mutated: 'Mutated', unhealthy: 'Unhealthy' } as const;
const VARIANT = { healthy: 'default', mutated: 'secondary', unhealthy: 'destructive' } as const;

export function ChainBraidsPanel() {
  const [braids, setBraids] = useState<PeerBraid[]>(() => getPeerBraids());
  const [lineage, setLineage] = useState<CromoLineage | null>(() => readCromoLineage());
  const [linked, setLinked] = useState(() => getLinkedChains());
  useEffect(() => {
    const refresh = () => {
      setLinked(getLinkedChains());
      setBraids(getPeerBraids());
      setLineage(readCromoLineage());
    };
    window.addEventListener(CROMO_EVENT, refresh);
    window.addEventListener(CROMO_LINEAGE_EVENT, refresh);
    window.addEventListener(CROSS_CHAIN_EVENT, refresh);
    return () => {
      window.removeEventListener(CROMO_EVENT, refresh);
      window.removeEventListener(CROMO_LINEAGE_EVENT, refresh);
      window.removeEventListener(CROSS_CHAIN_EVENT, refresh);
    };
  }, []);

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base"><Dna className="h-4 w-4" /> Chain Braids</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p className="text-xs text-muted-foreground">Rebuilt locally from exchanged chain blocks and saved on this device.</p>
        {lineage && (
          <div className="rounded-md border bg-muted/30 p-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium">Current coin lineage · {lineage.cromoId.slice(0, 8)}…</p>
              <Badge variant={VARIANT[lineage.health]}>{LABEL[lineage.health]}</Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Epoch {lineage.epoch}{' · '}Generation {lineage.generation}{' · '}Block #{lineage.blockIndex}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">New hollow coins carry this lineage.</p>
          </div>
        )}
        {linked.map(({ chainId, origin, braid }) => (
          <div key={chainId} className="rounded-md border bg-muted/30 p-2">
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 truncate text-xs font-medium">Linked chain · {chainId}</p>
              {braid && <Badge variant={VARIANT[braid.health]}>{LABEL[braid.health]}</Badge>}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              First met at {origin.minedOn} block #{origin.block.index}{' · '}{formatDistanceToNow(Date.parse(origin.block.timestamp), { addSuffix: true })}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {braid
                ? `${braid.strands[0].blockCount + braid.strands[1].blockCount} blocks since, on both chains together`
                : 'Waiting to hear what the other chain added since.'}
            </p>
          </div>
        ))}
        {braids.length === 0 ? (
          <p className="text-muted-foreground">{linked.length ? 'No braids within this chain yet.' : 'No braids yet.'} They form when a peer shares its chain.</p>
        ) : braids.map(({ peerId, braid }) => (
          <div key={peerId} className="flex items-center justify-between gap-2 rounded-md border p-2">
            <div className="min-w-0">
              <p className="truncate font-mono text-xs">{peerId}</p>
              <p className="text-xs text-muted-foreground">
                {braid.lockedWalletCount} locked wallet{braid.lockedWalletCount === 1 ? '' : 's'}
                {' · '}{braid.isFinalized ? 'final' : 'held'}
                {braid.quarantined.length > 0 && ` · ${braid.quarantined.length} set aside`}
                {' · '}{formatDistanceToNow(braid.createdAt, { addSuffix: true })}
              </p>
            </div>
            <Badge variant={VARIANT[braid.health]}>{LABEL[braid.health]}</Badge>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
