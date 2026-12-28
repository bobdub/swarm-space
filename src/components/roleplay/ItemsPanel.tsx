import { Fragment, useState } from 'react';
import { ArrowLeftRight, Minus, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { addItem, changeQuantity, cleanItemName, findDeclared, removeItem, type Declared, type Item } from '@/lib/roleplay/items';
import type { Lot } from '@/lib/roleplay/log';
import type { Won } from '@/lib/roleplay/savedGame';
import { amountOf, amountText, type VaultAsset } from '@/lib/roleplay/vaultPool';

export interface TradePlayer { id: string; name: string; items: readonly Item[] }
/** A swap waiting for an answer, as this player sees it. */
export interface SwapOffer { from: string; name: string; mine: boolean; give: Lot; want: Lot }

const lot = (l: Lot) => `${l.quantity} ${l.name}`;
const NOTHING = '\u0000nothing';

/** What this player carries: finds from the board arrive by themselves, anything else is typed in. */
export function ItemsPanel({ items, declared, vault, won, players, offers, canSend, onSend, onOffer, onAnswer, onChange: setItems, onDeclare }: {
  items: Item[];
  /** The items the table knows of, for their boosts. */
  declared: readonly Declared[];
  /** What is left of the Dragon Master's own rewards, and what this player got of them. */
  vault: readonly VaultAsset[];
  won?: Won;
  /** Who an item can be sent to or swapped with, while a game is on. */
  players: readonly TradePlayer[];
  /** Swaps offered to this player, and the one they offered. */
  offers: readonly SwapOffer[];
  /** Nothing else is on its way. */
  canSend: boolean;
  onSend: (playerId: string, item: string, quantity: number) => void;
  onOffer: (playerId: string, give: Lot, want: Lot) => void;
  /** Accept or turn down an offer; `false` on one's own takes it back. */
  onAnswer: (from: string, yes: boolean) => void;
  onChange: (edit: (items: Item[]) => Item[]) => void;
  /** Tells everyone about an item typed in here. */
  onDeclare: (name: string) => void;
}) {
  const [name, setName] = useState('');
  /** The item whose send-or-swap form is open. */
  const [trading, setTrading] = useState<string | null>(null);
  const got = Object.values(won ?? {});
  const left = vault.filter((a) => a.left > 0);
  const has = (l: Lot) => items.some((i) => i.name.toLowerCase() === l.name.toLowerCase() && i.quantity >= l.quantity);

  return (
    <div className="flex h-full min-h-0 flex-col short:block short:overflow-y-auto">
      <form
        className="flex gap-2 p-3"
        onSubmit={(e) => { e.preventDefault(); setItems((list) => addItem(list, name)); onDeclare(cleanItemName(name)); setName(''); }}
      >
        <Input aria-label="Item name" placeholder="A rope, a rusty sword…" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" disabled={!name.trim()}>Add</Button>
      </form>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 short:overflow-visible">
        {offers.length > 0 && (
          <ul aria-label="Swaps" className="mb-2 space-y-2">
            {offers.map((o) => (
              <li key={o.from} className="rounded-lg bg-accent/15 p-2 text-sm [overflow-wrap:anywhere]">
                {o.mine ? (
                  <>
                    <p>You offered {o.name} {lot(o.give)} for {lot(o.want)}.</p>
                    <Button size="sm" variant="ghost" className="mt-1" onClick={() => onAnswer(o.from, false)}>Take it back</Button>
                  </>
                ) : (
                  <>
                    <p><span className="font-medium">{o.name}</span> offers {lot(o.give)} for your {lot(o.want)}.</p>
                    {!has(o.want) && <p className="text-xs text-foreground/70">You do not have {lot(o.want)}.</p>}
                    <div className="mt-1 flex justify-end gap-2">
                      <Button size="sm" variant="ghost" onClick={() => onAnswer(o.from, false)}>No thanks</Button>
                      <Button size="sm" disabled={!has(o.want)} onClick={() => onAnswer(o.from, true)}>Swap</Button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <ul aria-label="Your items">
          {items.length === 0 && <li className="text-sm text-foreground/60">Nothing earned yet. What your piece finds on the board lands here.</li>}
          {items.map((item) => {
            const boost = findDeclared(declared, item.name)?.boost;
            return (
              <Fragment key={item.name}>
                <li className="flex min-h-11 items-center text-sm">
                  <span className="min-w-0 flex-1 break-words">{item.name}{!!boost && <span className="ml-1.5 text-accent tabular-nums">+{boost}</span>}</span>
                  <Button size="icon" variant="ghost" aria-label={`One less ${item.name}`} disabled={item.quantity === 0} onClick={() => setItems((l) => changeQuantity(l, item.name, -1))}>
                    <Minus className="h-4 w-4" />
                  </Button>
                  <output aria-label={`${item.name} quantity`} className="min-w-7 text-center tabular-nums">{item.quantity}</output>
                  <Button size="icon" variant="ghost" aria-label={`One more ${item.name}`} onClick={() => setItems((l) => changeQuantity(l, item.name, 1))}>
                    <Plus className="h-4 w-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Send or swap ${item.name}`}
                    title="Send or swap"
                    aria-expanded={trading === item.name}
                    className="text-accent"
                    disabled={!players.length || !item.quantity}
                    onClick={() => setTrading((s) => (s === item.name ? null : item.name))}
                  >
                    <ArrowLeftRight className="h-4 w-4" />
                  </Button>
                  <Button size="icon" variant="ghost" aria-label={`Remove ${item.name}`} className="text-foreground/60" onClick={() => setItems((l) => removeItem(l, item.name))}>
                    <X className="h-4 w-4" />
                  </Button>
                </li>
                {trading === item.name && item.quantity > 0 && players.length > 0 && (
                  <li>
                    <TradeForm
                      item={item}
                      players={players}
                      canSend={canSend}
                      onSend={(to, quantity) => { onSend(to, item.name, quantity); setTrading(null); }}
                      onOffer={(to, quantity, want) => { onOffer(to, { name: item.name, quantity }, want); setTrading(null); }}
                    />
                  </li>
                )}
              </Fragment>
            );
          })}
        </ul>
        {(got.length > 0 || left.length > 0) && (
          <section aria-label="From the Dragon Master's vault" className="mt-3 rounded-lg bg-gold/10 px-2 py-1.5 text-sm">
            {got.length > 0 && <p>In your wallet from this game: <span className="font-medium text-gold">{got.map((w) => amountText(amountOf(w.micros), w.ticker)).join(', ')}</span></p>}
            {left.length > 0 && <p className="text-foreground/80">In the vault, to be won or given: {left.map((a) => amountText(amountOf(a.left), a.ticker)).join(', ')}</p>}
          </section>
        )}
        {declared.length > 0 && (
          <>
            <h3 className="mt-3 border-t border-border pt-2 text-xs font-medium text-foreground/70">All items in the game</h3>
            <ul aria-label="All items in the game" className="mt-1 flex flex-wrap gap-1.5 text-xs">
              {declared.map((d) => (
                <li key={d.name} className="max-w-full rounded-full border border-border px-2 py-0.5 [overflow-wrap:anywhere]">
                  {d.name}{d.boost > 0 && <span className="ml-1 text-accent tabular-nums">+{d.boost}</span>}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-foreground/60">Tap a player on the board to see what they carry.</p>
          </>
        )}
      </div>
    </div>
  );
}

const whole = (text: string, most: number): number | null => {
  const n = Number(text);
  return Number.isInteger(n) && n >= 1 && n <= most ? n : null;
};

/** Give some of an item to a player, or offer it for something of theirs. */
function TradeForm({ item, players, canSend, onSend, onOffer }: {
  item: Item;
  players: readonly TradePlayer[];
  canSend: boolean;
  onSend: (playerId: string, quantity: number) => void;
  onOffer: (playerId: string, quantity: number, want: Lot) => void;
}) {
  const [chosen, setChosen] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [wanted, setWanted] = useState(NOTHING);
  const [wantedCount, setWantedCount] = useState('1');
  const to = players.find((p) => p.id === chosen) ?? (players.length === 1 ? players[0] : undefined);
  const theirs = to?.items.find((i) => i.name === wanted);
  const count = whole(quantity, item.quantity);
  const back = theirs ? whole(wantedCount, theirs.quantity) : null;
  const ready = !!to && !!count && (theirs ? !!back : canSend);
  return (
    <form
      className="mb-2 space-y-2 rounded-lg bg-muted/40 p-2 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready || !to || !count) return;
        if (theirs && back) onOffer(to.id, count, { name: theirs.name, quantity: back });
        else onSend(to.id, count);
      }}
    >
      <div className="flex items-center gap-2">
        <span className="w-8 shrink-0">Give</span>
        <Input aria-label="How many to give" type="number" inputMode="numeric" min={1} max={item.quantity} value={quantity} onChange={(e) => setQuantity(e.target.value)} className="w-16 shrink-0" />
        <span className="shrink-0">to</span>
        <Select value={to?.id ?? ''} onValueChange={(id) => { setChosen(id); setWanted(NOTHING); }}>
          <SelectTrigger aria-label="Player" className="min-w-0"><SelectValue placeholder="Player" /></SelectTrigger>
          <SelectContent>{players.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="flex items-center gap-2">
        <span className="w-8 shrink-0">For</span>
        {theirs && <Input aria-label="How many in return" type="number" inputMode="numeric" min={1} max={theirs.quantity} value={wantedCount} onChange={(e) => setWantedCount(e.target.value)} className="w-16 shrink-0" />}
        <Select value={theirs ? wanted : NOTHING} onValueChange={setWanted}>
          <SelectTrigger aria-label="In return" className="min-w-0"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NOTHING}>Nothing, it is a gift</SelectItem>
            {to?.items.map((i) => <SelectItem key={i.name} value={i.name}>{i.name} ({i.quantity})</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <Button type="submit" size="sm" className="w-full" disabled={!ready}>{theirs ? 'Offer the swap' : 'Send'}</Button>
    </form>
  );
}
