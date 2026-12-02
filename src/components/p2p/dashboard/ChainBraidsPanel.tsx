/** Chain Braids — read-only view of Cromo braids formed with peers' chains. */
import { useEffect, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { Dna } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { CROMO_EVENT, getPeerBraids, type PeerBraid } from '@/lib/blockchain/cromo/cromoChainBridge';

const LABEL = { healthy: 'Healthy', mutated: 'Mutated', unhealthy: 'Unhealthy' } as const;
const VARIANT = { healthy: 'default', mutated: 'secondary', unhealthy: 'destructive' } as const;

export function ChainBraidsPanel() {
  const [braids, setBraids] = useState<PeerBraid[]>(() => getPeerBraids());
  useEffect(() => {
    const refresh = () => setBraids(getPeerBraids());
    window.addEventListener(CROMO_EVENT, refresh);
    return () => window.removeEventListener(CROMO_EVENT, refresh);
  }, []);

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base"><Dna className="h-4 w-4" /> Chain Braids</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p className="text-xs text-muted-foreground">Rebuilt locally from exchanged chain blocks and saved on this device.</p>
        {braids.length === 0 ? (
          <p className="text-muted-foreground">No braids yet. They form when a peer shares its chain.</p>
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
