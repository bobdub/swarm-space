import { useState } from 'react';
import { Gift, Minus, Plus, WalletCards } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { MAX_BOOST, type Declared } from '@/lib/roleplay/items';
import { amountOf, amountText, isPayable, microsOf, type VaultAsset } from '@/lib/roleplay/vaultPool';

export interface GiftPlayer {
  id: string;
  name: string;
  /** Can they be sent something of value? A guest has no wallet, and an account must be confirmed over a direct link first. */
  wallet: 'ready' | 'guest' | 'unknown';
}

/** The Dragon Master's items: every one the table knows of, its boost, what the vault holds, and giving any of them to a player. */
export function MasterItemsPanel({ items, vault, hasWallet, players, live, onDeclare, onReward, onGift }: {
  items: readonly Declared[];
  /** What is left of the Dragon Master's own rewards. */
  vault: readonly VaultAsset[];
  /** They could store some: a guest cannot. */
  hasWallet: boolean;
  players: readonly GiftPlayer[];
  live: boolean;
  /** Adds an item, or changes the boost of one. */
  onDeclare: (name: string, boost: number) => void;
  onReward: (playerId: string, item: string, quantity: number) => void;
  /** Sends some of the vault to a player's wallet. False when it could not. */
  onGift: (playerId: string, asset: string, micros: number) => boolean;
}) {
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState('');
  const [quantity, setQuantity] = useState('1');
  /** The gift to be confirmed. It says who and how much, so changing either puts it away. */
  const [asked, setAsked] = useState<string | null>(null);
  const to = players.find((p) => p.id === chosen) ?? (players.length === 1 ? players[0] : undefined);
  const count = Number(quantity);
  const ready = live && !!to && Number.isInteger(count) && count >= 1 && count <= 9999;
  const micros = Number.isFinite(count) && amountOf(microsOf(count)) === count ? microsOf(count) : 0;
  const reachable = to?.wallet === 'ready';
  const left = vault.filter((a) => a.left > 0);
  const hint = !live ? 'Start the game to give items to players.' : !players.length ? 'No players to give items to yet.' : null;

  return (
    <div className="flex h-full min-h-0 flex-col short:block short:overflow-y-auto">
      <form className="flex gap-2 p-3 pb-2" onSubmit={(e) => { e.preventDefault(); onDeclare(name, 0); setName(''); }}>
        <Input aria-label="Item name" placeholder="Add an item players can earn" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" disabled={!name.trim()}>Add</Button>
      </form>
      {hint ? <p className="px-3 pb-2 text-xs text-foreground/60">{hint}</p> : (
        <div className="flex items-center gap-2 px-3 pb-2 text-sm">
          <span className="shrink-0">Give</span>
          <Input aria-label="How many" type="number" inputMode="decimal" min={0} step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} className="w-20 shrink-0" />
          <span className="shrink-0">to</span>
          <Select value={to?.id ?? ''} onValueChange={setChosen}>
            <SelectTrigger aria-label="Player" className="min-w-0"><SelectValue placeholder="Player" /></SelectTrigger>
            <SelectContent>{players.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 short:overflow-visible">
        {(left.length > 0 || hasWallet) && (
          <section aria-labelledby="roleplay-vault-items" className="mb-2 rounded-lg bg-gold/10 px-2 py-1.5">
            <h3 id="roleplay-vault-items" className="flex items-center gap-1.5 text-xs font-medium text-gold"><WalletCards aria-hidden className="h-3.5 w-3.5" /> From your vault</h3>
            {left.length === 0 && <p className="py-1 text-xs text-foreground/70">Store rewards under Vault, and give them to players from here.</p>}
            {live && to && left.length > 0 && !reachable && (
              <p className="py-1 text-xs text-foreground/70">
                {to.wallet === 'guest' ? `${to.name} plays as a guest, without a wallet to send these to.` : `${to.name}'s account is not confirmed yet. It needs a direct link between the two of you.`}
              </p>
            )}
            <ul aria-label="Vault rewards">
              {left.map((a) => {
                const payable = live && reachable && isPayable(a, micros);
                const key = `${a.id} ${to?.id} ${micros}`;
                return (
                  <li key={a.id} className="text-sm">
                    <div className="flex min-h-11 items-center gap-2">
                      <span className="min-w-0 flex-1 break-words">{a.ticker} <span className="text-foreground/70">{amountText(amountOf(a.left), '').trim()} left</span></span>
                      <Button size="icon" variant="ghost" aria-label={to ? `Give ${a.ticker} to ${to.name}` : `Give ${a.ticker}`} aria-expanded={payable && asked === key} title="Give" className="text-gold" disabled={!payable} onClick={() => setAsked((held) => (held === key ? null : key))}>
                        <Gift className="h-4 w-4" />
                      </Button>
                    </div>
                    {payable && asked === key && (
                      <div role="group" aria-label="Confirm the gift" className="mb-1.5 rounded-lg bg-background/60 p-2">
                        <p>Send {amountText(count, a.ticker)} to {to.name}&apos;s wallet? It cannot be taken back.</p>
                        <div className="mt-1 flex justify-end gap-2">
                          <Button size="sm" variant="ghost" onClick={() => setAsked(null)}>Cancel</Button>
                          <Button size="sm" onClick={() => { if (onGift(to.id, a.id, micros)) setAsked(null); }}>Send</Button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        <ul aria-label="Items in the game">
          {items.length === 0 && <li className="text-sm text-foreground/60">No items yet. Those the players add appear here too.</li>}
          {items.map((item) => (
            <li key={item.name} className="flex min-h-11 items-center gap-0.5 text-sm">
              <span className="min-w-0 flex-1 break-words">{item.name}</span>
              <Button size="icon" variant="ghost" aria-label={`Lower the boost of ${item.name}`} disabled={item.boost === 0} onClick={() => onDeclare(item.name, item.boost - 1)}>
                <Minus className="h-4 w-4" />
              </Button>
              <output aria-label={`${item.name} boost`} className={`min-w-7 text-center tabular-nums ${item.boost ? 'text-accent' : 'text-foreground/60'}`}>+{item.boost}</output>
              <Button size="icon" variant="ghost" aria-label={`Raise the boost of ${item.name}`} disabled={item.boost === MAX_BOOST} onClick={() => onDeclare(item.name, item.boost + 1)}>
                <Plus className="h-4 w-4" />
              </Button>
              <Button size="icon" variant="ghost" aria-label={to ? `Give ${item.name} to ${to.name}` : `Give ${item.name}`} title="Give" className="text-gold" disabled={!ready} onClick={() => to && onReward(to.id, item.name, count)}>
                <Gift className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
