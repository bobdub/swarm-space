import { useEffect, useId, useState } from 'react';
import { Loader2, LockKeyhole } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { VaultView } from '@/hooks/useAdventureVault';
import { useNativeAssets } from '@/hooks/useNativeAssets';
import { NATIVE_ASSET_ID } from '@/lib/blockchain/network';
import { NATIVE_ETH_ASSET_ID } from '@/lib/blockchain/wallets/nativeEth';
import { NATIVE_MINTME_ASSET_ID } from '@/lib/blockchain/wallets/nativeMintmeLedger';
import type { TipAsset } from '@/lib/blockchain/wallets/walletTips';
import { CREDITS_ID } from '@/lib/roleplay/adventureVault';
import { chanceOf } from '@/lib/roleplay/squares';
import { amountOf, amountText, sumsText, type VaultAsset } from '@/lib/roleplay/vaultPool';

/** The wallet list's names for assets whose transfers call them something else. */
const TRANSFER_IDS: Record<string, string> = {
  SWARM: NATIVE_ASSET_ID, CREDIT: CREDITS_ID, MINTME: NATIVE_MINTME_ASSET_ID, ETH: NATIVE_ETH_ASSET_ID,
};

/** The Dragon Master's rewards: put some in, see what is left, take them back. */
export function VaultPanel({ view, userId }: { view: VaultView; userId: string }) {
  const { vault, pool, owed, problem, filled } = view;
  const wallet = useNativeAssets(userId);
  const [movable, setMovable] = useState<TipAsset[]>([]);
  const [assetId, setAssetId] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState<'store' | 'close' | null>(null);
  const field = useId();

  // What can be stored changes with the wallet and with what is already in the vault.
  useEffect(() => {
    let live = true;
    void vault.assets().then((assets) => { if (live) setMovable(assets); }).catch(() => undefined);
    return () => { live = false; };
  }, [vault, wallet, pool]);

  const choices = wallet.map((a) => {
    const id = TRANSFER_IDS[a.id] ?? a.id;
    const asset = movable.find((m) => m.id === id);
    const free = !asset || asset.unavailable ? 0 : asset.balance;
    return { id, label: a.label, symbol: a.symbol, free };
  });
  const chosen = choices.find((c) => c.id === assetId);
  const value = Number(amount);
  const ready = !!chosen && value > 0 && !busy;

  const run = async (kind: 'store' | 'close', work: () => Promise<string>) => {
    setBusy(kind);
    try { toast.success(await work()); } catch (err) {
      toast.error(kind === 'store' ? 'Nothing was stored' : 'Not everything came back', { description: err instanceof Error ? err.message : undefined });
    } finally { setBusy(null); }
  };

  const store = () => {
    if (ready) void run('store', async () => {
      await vault.store(chosen.id, value);
      setAmount('');
      return `${amountText(value, chosen.symbol)} stored in the vault`;
    });
  };

  return (
    <section aria-labelledby={`${field}-title`} className="space-y-3">
      <div>
        <h2 id={`${field}-title`} className="text-sm font-medium">Add custom game rewards</h2>
        <p className="mt-1 text-sm text-foreground/60">Players can win these on the squares, and you can give them away under Items. What is left comes back to you when you end the game.</p>
      </div>
      {/* Not a form of its own: it also stands inside the character form, which Enter must not send. */}
      <div className="space-y-2">
        <Label htmlFor={`${field}-asset`} className="sr-only">Asset</Label>
        <Select value={assetId} onValueChange={setAssetId}>
          <SelectTrigger id={`${field}-asset`}><SelectValue placeholder={choices.length ? 'Choose an asset' : 'Your wallet is empty'} /></SelectTrigger>
          <SelectContent>
            {choices.map((c) => (
              <SelectItem key={c.id} value={c.id} disabled={!c.free}>
                {c.label} ({c.free ? amountText(c.free, '').trim() : 'cannot be stored'})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex gap-2">
          <Input
            aria-label="Load value"
            placeholder="Load value"
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); store(); } }}
            className="min-w-0"
          />
          <Button type="button" disabled={!ready} onClick={store} className="shrink-0 gap-2">
            {busy === 'store' ? <Loader2 className="h-4 w-4 animate-spin" /> : <LockKeyhole className="h-4 w-4" />} Store in vault
          </Button>
        </div>
        {assetId === CREDITS_ID && <p className="text-xs text-foreground/60">Credits stay in your wallet until somebody wins them. Keep enough there.</p>}
      </div>
      <VaultReserves pool={pool} />
      {owed > 0 && (
        <p role="status" className="text-sm text-gold">
          {owed} {owed === 1 ? 'reward is' : 'rewards are'} on the way.{problem ? ` ${problem}` : ''}
        </p>
      )}
      {filled && (
        <Button type="button" variant="outline" size="sm" disabled={!!busy} onClick={() => void run('close', async () => {
          const back = await vault.close();
          return back.length ? `${sumsText(back)} back in your wallet` : 'The vault is empty';
        })}
        >
          {busy === 'close' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Take everything back
        </Button>
      )}
    </section>
  );
}

/** What is left to win, and how often it turns up. */
export function VaultReserves({ pool }: { pool: readonly VaultAsset[] }) {
  if (!pool.length) return null;
  return (
    <ul aria-label="In the vault" className="space-y-2.5">
      {pool.map((a) => (
        <li key={a.id} className="text-sm">
          <div className="flex justify-between gap-2">
            <span className="min-w-0 break-words font-medium">{amountText(amountOf(a.left), a.ticker)}</span>
            <span className="shrink-0 text-foreground/70">{a.left ? `${Math.round(chanceOf(a, pool) * 100)}% of squares` : 'All won'}</span>
          </div>
          <div aria-hidden className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
            <span className="block h-full rounded-full bg-gold" style={{ width: `${(a.left / a.total) * 100}%` }} />
          </div>
          <p className="mt-0.5 text-xs text-foreground/60">of {amountText(amountOf(a.total), a.ticker)} stored</p>
        </li>
      ))}
    </ul>
  );
}
