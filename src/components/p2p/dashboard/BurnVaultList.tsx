/**
 * BurnVaultList — what this device retired to the Burn Vault. Read-only:
 * a burned file is refused from now on and a burned coin stays locked there.
 */
import { useEffect } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { Flame } from 'lucide-react';
import { hydrateBurnVault, useBurnedContent } from '@/lib/blockchain/burnVaultStore';

export function BurnVaultList() {
  const burned = useBurnedContent();
  useEffect(() => { void hydrateBurnVault(); }, []);
  const coins = burned.filter((b) => b.coinId).length;

  return (
    <details className="rounded-md border border-foreground/10" data-testid="burn-vault-list">
      <summary className="cursor-pointer p-2 text-xs flex items-center gap-1.5">
        <Flame className="h-3 w-3 text-destructive" />
        <span>Burn Vault</span>
        <span className="text-muted-foreground">({burned.length} file{burned.length === 1 ? '' : 's'} · {coins} coin{coins === 1 ? '' : 's'})</span>
      </summary>
      <div className="space-y-1 p-2 pt-0">
        {burned.length === 0 ? (
          <p className="text-xs text-foreground/35">Nothing burned. Burn an older file to stop holding and sharing it on this device.</p>
        ) : (
          burned.slice(0, 50).map((b) => (
            <div key={b.contentHash} className="text-[0.65rem] text-foreground/60" data-testid="burn-vault-entry">
              <div className="truncate font-mono" title={b.contentHash}>{b.name || b.contentHash}</div>
              <div className="text-foreground/40 break-all">
                {formatDistanceToNow(new Date(b.burnedAt), { addSuffix: true })}
                {b.coinId ? ` · coin ${b.coinId} locked in the Burn Vault` : ' · no coin moved'}
              </div>
            </div>
          ))
        )}
        {burned.length > 50 && <div className="text-[0.55rem] text-foreground/40">+ {burned.length - 50} more</div>}
      </div>
    </details>
  );
}
