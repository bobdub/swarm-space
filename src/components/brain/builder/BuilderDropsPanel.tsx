/**
 * BuilderDropsPanel — the Builder's Drops tab: leave tokens from the wallet
 * where you stand, for whoever finds them, and take back your own drops.
 * Project rules: `role="form"` (no native <form>), every button `type="button"`.
 */
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getCurrentUser } from '@/lib/auth';
import { CUSTOM_TOKENS_EVENT } from '@/lib/blockchain/deposits/customTokens';
import type { TipAsset } from '@/lib/blockchain/wallets/tipRules';
import { dropView, isDropOpen, type LedgerView } from '@/lib/tokenHolds/holdLedger';
import { claimDrop, dropTokens, droppableAssets } from '@/lib/tokenHolds/holdActions';
import { listDrops } from '@/lib/tokenHolds/holdStore';
import { dropSpot } from '@/lib/tokenHolds/dropSpot';
import { useHolds, useOnline } from '@/lib/tokenHolds/useHolds';

const CARD = 'rounded-xl border border-border/50 bg-muted/25 p-2.5 text-[12px]';
const HEADING = 'mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground';
const BUTTON = 'min-h-9 rounded-full bg-primary px-3.5 text-[12px] font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-40';

const amountText = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 8 });

export function BuilderDropsPanel({ selfId, projectId = null, className = '' }: { selfId?: string; projectId?: string | null; className?: string }) {
  const me = getCurrentUser()?.id;
  const online = useOnline();
  const drops = useHolds(useCallback((ledger: LedgerView) => listDrops().map((d) => dropView(ledger, d)).filter((v) => v.drop.ownerId === me && isDropOpen(v)), [me]));
  const [assets, setAssets] = useState<TipAsset[] | null>(null);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!me) { setAssets([]); return; }
    let live = true;
    const read = () => { void droppableAssets(me).then((list) => { if (live) setAssets(list); }).catch(() => { if (live) setAssets((a) => a ?? []); }); };
    read();
    const events = ['blockchain-transaction', 'wallet-tip-updated', 'creator-vault-update', CUSTOM_TOKENS_EVENT];
    for (const e of events) window.addEventListener(e, read);
    return () => { live = false; for (const e of events) window.removeEventListener(e, read); };
  }, [me]);

  if (projectId) return <p className={`text-[12px] text-muted-foreground ${className}`}>Token drops lie in the Main Brain, where everyone can find them. Go there to leave one.</p>;

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await action(); toast.success(done); return true; }
    catch (err) { toast.error((err as Error).message); return false; }
    finally { setBusy(false); }
  };
  const drop = (asset: TipAsset) => {
    const amount = Number(amounts[asset.id]);
    void run(async () => dropTokens(asset, amount, dropSpot(selfId)), `${amountText(amount)} ${asset.ticker} dropped here`)
      .then((ok) => { if (ok) setAmounts((a) => ({ ...a, [asset.id]: '' })); });
  };

  return (
    <div className={`space-y-4 ${className}`} data-testid="builder-drops">
      <section>
        <h3 className={HEADING}>Drop tokens where you stand</h3>
        <p className="mb-2 text-[12px] text-muted-foreground">
          The first player to find and click a drop keeps it.{!online && ' Connect to a peer to drop something.'}
        </p>
        {assets === null ? <p className="text-[12px] text-muted-foreground">Reading your wallet…</p>
          : assets.length === 0 ? <p className="text-[12px] text-muted-foreground">You have no tokens to drop. Creator tokens, SWARM and imported tokens show here.</p> : (
            <ul className="space-y-2">
              {assets.map((a) => {
                const amount = Number(amounts[a.id]);
                const over = amount > a.balance;
                return (
                  <li key={a.id} className={CARD} data-testid={`drop-asset-${a.id}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0">
                        <span className="font-semibold">{a.ticker}</span>{' '}
                        <span className="tabular-nums text-muted-foreground">{amountText(a.balance)} held</span>
                      </span>
                      <div role="form" aria-label={`Drop ${a.ticker}`} className="flex items-center gap-2">
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          max={a.balance}
                          aria-label={`Amount of ${a.ticker} to drop`}
                          placeholder="Amount"
                          value={amounts[a.id] ?? ''}
                          onChange={(e) => setAmounts((all) => ({ ...all, [a.id]: e.target.value }))}
                          onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); }}
                          className="h-9 w-24 rounded-lg border border-border/60 bg-background/60 px-2 text-base tabular-nums sm:text-[13px]"
                        />
                        <button type="button" disabled={busy || !online || !(amount > 0) || over} onClick={() => drop(a)} className={BUTTON}>Drop</button>
                      </div>
                    </div>
                    {over && <p className="mt-1 text-[11px] text-amber-400">You hold {amountText(a.balance)} {a.ticker}.</p>}
                  </li>
                );
              })}
            </ul>
          )}
      </section>
      {drops.length > 0 && (
        <section>
          <h3 className={HEADING}>Your drops still lying out there</h3>
          <ul className="space-y-2">
            {drops.map(({ drop: d }) => (
              <li key={d.id} className={`${CARD} flex items-center justify-between gap-2`}>
                <span className="font-semibold tabular-nums">{amountText(d.amount)} {d.ticker}</span>
                <button type="button" disabled={busy || !online} onClick={() => void run(() => claimDrop(d), `${amountText(d.amount)} ${d.ticker} taken back`)}
                  className="min-h-9 rounded-full border border-border/60 px-3 text-[12px] hover:bg-muted/60 disabled:opacity-40">
                  Take back
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
