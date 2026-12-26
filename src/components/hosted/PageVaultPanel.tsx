import { useCallback, useEffect, useId, useState } from 'react';
import { Loader2, LockKeyhole } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getCurrentUser } from '@/lib/auth';
import type { TipAsset } from '@/lib/blockchain/wallets/walletTips';
import { subscribeHosted, type VaultLimits } from '@/lib/hosted/hostedStore';
import { fillVault, readVault, setLimits, settleWins, takeBack, vaultAssets, type VaultView } from '@/lib/hosted/pageVault';
import { amountOf, amountText, microsOf } from '@/lib/roleplay/vaultPool';
import { subscribeHolds } from '@/lib/tokenHolds/holdStore';

const MINUTE = 60_000;

/** The tokens a hosted page can pay its winners, and the limits every payment has to pass. */
export function PageVaultPanel({ address }: { address: string }) {
  const field = useId();
  const [view, setView] = useState<VaultView | null>(null);
  const [assets, setAssets] = useState<TipAsset[]>([]);
  const [chosen, setChosen] = useState('');
  const [amount, setAmount] = useState('');
  const [reward, setReward] = useState('1');
  const [perPlayer, setPerPlayer] = useState('1');
  const [minutes, setMinutes] = useState('60');
  const [busy, setBusy] = useState<'fill' | 'limits' | 'back' | null>(null);

  const read = useCallback(async () => {
    const me = getCurrentUser()?.id;
    const [next, wallet] = await Promise.all([readVault(address), me ? vaultAssets(me) : []]);
    setView(next);
    setAssets(wallet);
  }, [address]);

  useEffect(() => {
    const again = () => void read().catch((error) => console.warn('[hosted] the vault could not be read', error));
    again();
    const stops = [subscribeHosted(again), subscribeHolds(again)];
    window.addEventListener('blockchain-transaction', again);
    return () => { for (const stop of stops) stop(); window.removeEventListener('blockchain-transaction', again); };
  }, [read]);

  const setup = view?.setup ?? null;
  // The limits in force fill the boxes when the vault is first read, not over what is being typed.
  const inForce = setup && `${setup.maxMicros}|${setup.perPlayer}|${setup.cooldownMs}`;
  useEffect(() => {
    if (!inForce) return;
    const [max, wins, cooldown] = inForce.split('|').map(Number);
    setReward(String(amountOf(max)));
    setPerPlayer(String(wins));
    setMinutes(String(cooldown / MINUTE));
  }, [inForce]);

  if (!view) return null;
  const locked = view.held[0];
  // One kind of token at a time, so a filled vault takes only more of its own.
  const choices = locked ? assets.filter((a) => a.id === locked.assetId) : assets;
  const asset = choices.find((a) => a.id === (locked?.assetId ?? chosen));
  const limits = (): VaultLimits => ({ maxMicros: microsOf(Number(reward)), perPlayer: Number(perPlayer), cooldownMs: Number(minutes) * MINUTE });

  const run = async (kind: NonNullable<typeof busy>, work: () => Promise<string>) => {
    setBusy(kind);
    try { toast.success(await work()); } catch (error) {
      toast.error(kind === 'fill' ? 'Nothing was locked' : kind === 'back' ? 'Not everything came back' : 'The limits were not changed', {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setBusy(null);
      void read().catch(() => undefined);
    }
  };

  const fill = () => asset && run('fill', async () => {
    await fillVault(address, asset, Number(amount), limits());
    setAmount('');
    return `${amountText(Number(amount), asset.ticker)} locked in the Page Vault`;
  });

  const number = (name: string, label: string, value: string, set: (value: string) => void, min: number, step: string) => (
    <div className="space-y-1">
      <Label htmlFor={`${field}-${name}`}>{label}</Label>
      <Input id={`${field}-${name}`} type="number" inputMode="decimal" min={min} step={step} value={value} onChange={(e) => set(e.target.value)} />
    </div>
  );

  return (
    <section aria-labelledby={`${field}-title`} className="space-y-3 rounded-md border border-border p-4">
      <div>
        <h2 id={`${field}-title`} className="flex items-center gap-2 text-sm font-medium"><LockKeyhole className="h-4 w-4" aria-hidden /> Page Vault</h2>
        <p className="mt-1 text-sm text-foreground/70">
          Tokens locked here pay players when your rules return <code>win: true</code>. Whatever the rules or a player ask for, payments stay within these limits.
        </p>
      </div>
      {locked && (
        <p className="text-sm font-medium">
          {amountText(amountOf(locked.micros), locked.ticker)} left to win{!setup && ', not in use on this device. Lock some more to set its limits, or take it back.'}
        </p>
      )}
      {view.owed > 0 && (
        <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-gold">
          {view.owed} {view.owed === 1 ? 'reward is' : 'rewards are'} on the way.{view.problem ? ` ${view.problem}` : ''}
          <Button type="button" size="sm" variant="outline" onClick={() => void settleWins().then(read).catch(() => undefined)}>Send now</Button>
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        {number('reward', 'Most tokens per win', reward, setReward, 0, 'any')}
        {number('wins', 'Wins per player', perPlayer, setPerPlayer, 1, '1')}
        {number('wait', 'Minutes between wins', minutes, setMinutes, 0, 'any')}
      </div>
      <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <div className="space-y-1">
          <Label htmlFor={`${field}-asset`}>Token</Label>
          <Select value={asset?.id ?? ''} onValueChange={setChosen} disabled={!!locked}>
            <SelectTrigger id={`${field}-asset`}><SelectValue placeholder={choices.length ? 'Choose a token' : 'No tokens to lock'} /></SelectTrigger>
            <SelectContent>
              {choices.map((a) => <SelectItem key={a.id} value={a.id}>{a.ticker} ({amountText(a.balance, '').trim()})</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {number('amount', 'Amount to lock', amount, setAmount, 0, 'any')}
        <Button type="button" className="gap-2" disabled={!asset || !(Number(amount) > 0) || !!busy} onClick={() => void fill()}>
          {busy === 'fill' ? <Loader2 className="h-4 w-4 animate-spin" /> : <LockKeyhole className="h-4 w-4" />} Lock
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        {setup && (
          <Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={() => void run('limits', async () => { await setLimits(address, limits()); return 'The new limits are in force'; })}>
            Save limits
          </Button>
        )}
        {locked && (
          <Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={() => void run('back', async () => {
            const back = await takeBack(address);
            return back.length ? `${back.map((b) => amountText(amountOf(b.micros), b.ticker)).join(', ')} back in your wallet` : 'The vault is empty';
          })}
          >
            {busy === 'back' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Take everything back
          </Button>
        )}
      </div>
      <p className="text-xs text-foreground/60">
        Limits count accounts, and anyone can make another account. Lock only what you would be glad to give away. Credits can't be locked, because they have no shared ledger.
      </p>
    </section>
  );
}
