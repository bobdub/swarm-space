import { useState } from 'react';
import { Gift, Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { MAX_BOOST, type Declared } from '@/lib/roleplay/items';

/** The Dragon Master's items: every one the table knows of, its boost, and giving it to a player. */
export function MasterItemsPanel({ items, players, live, onDeclare, onReward }: {
  items: readonly Declared[];
  players: ReadonlyArray<{ id: string; name: string }>;
  live: boolean;
  /** Adds an item, or changes the boost of one. */
  onDeclare: (name: string, boost: number) => void;
  onReward: (playerId: string, item: string, quantity: number) => void;
}) {
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState('');
  const [quantity, setQuantity] = useState('1');
  const to = players.find((p) => p.id === chosen) ?? (players.length === 1 ? players[0] : undefined);
  const count = Number(quantity);
  const ready = live && !!to && Number.isInteger(count) && count >= 1 && count <= 9999;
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
          <Input aria-label="How many" type="number" inputMode="numeric" min={1} max={9999} value={quantity} onChange={(e) => setQuantity(e.target.value)} className="w-16 shrink-0" />
          <span className="shrink-0">to</span>
          <Select value={to?.id ?? ''} onValueChange={setChosen}>
            <SelectTrigger aria-label="Player" className="min-w-0"><SelectValue placeholder="Player" /></SelectTrigger>
            <SelectContent>{players.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      )}
      <ul aria-label="Items in the game" className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 short:overflow-visible">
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
  );
}
