import { useEffect, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { addItem, changeQuantity, readItems, removeItem } from '@/lib/roleplay/items';
import { loadSaved, save } from '@/lib/roleplay/sessionSave';

/** What this player has earned: any name, any count. Stays in this tab. */
export function ItemsPanel({ userId }: { userId: string }) {
  const [items, setItems] = useState(() => readItems(loadSaved('items', userId)));
  const [name, setName] = useState('');
  useEffect(() => { save('items', userId, items); }, [items, userId]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <form
        className="flex gap-2 p-3"
        onSubmit={(e) => { e.preventDefault(); setItems((list) => addItem(list, name)); setName(''); }}
      >
        <Input aria-label="Item name" placeholder="Gold coins, a rusty key…" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" disabled={!name.trim()}>Add</Button>
      </form>
      <ul aria-label="Your items" className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {items.length === 0 && <li className="text-sm text-foreground/60">Nothing earned yet. Your list is only on this device.</li>}
        {items.map((item) => (
          <li key={item.name} className="flex min-h-11 items-center gap-1 text-sm">
            <span className="min-w-0 flex-1 break-words">{item.name}</span>
            <Button size="icon" variant="ghost" aria-label={`One less ${item.name}`} disabled={item.quantity === 0} onClick={() => setItems((l) => changeQuantity(l, item.name, -1))}>
              <Minus className="h-4 w-4" />
            </Button>
            <output aria-label={`${item.name} quantity`} className="min-w-7 text-center tabular-nums">{item.quantity}</output>
            <Button size="icon" variant="ghost" aria-label={`One more ${item.name}`} onClick={() => setItems((l) => changeQuantity(l, item.name, 1))}>
              <Plus className="h-4 w-4" />
            </Button>
            <Button size="icon" variant="ghost" aria-label={`Remove ${item.name}`} className="text-foreground/60" onClick={() => setItems((l) => removeItem(l, item.name))}>
              <X className="h-4 w-4" />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
