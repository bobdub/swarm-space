import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { makeCodes, MAX_CODES_AT_ONCE } from '@/lib/arcade/arcadeSales';
import { codesOf, salesOf, subscribeArcade, type CopyCode, type GameSale } from '@/lib/arcade/arcadeStore';
import { isForSale, type ArcadeGame } from '@/lib/arcade/gameListing';

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** For the author: who has a copy, and codes to hand out. `here`: this device has the game to give. */
export function GameSales({ game, here }: { game: ArcadeGame; here: boolean }) {
  const [rows, setRows] = useState<{ sales: GameSale[]; codes: CopyCode[] } | null>(null);
  const [many, setMany] = useState('5');
  const { address } = game;
  useEffect(() => {
    let live = true;
    const load = () => void Promise.all([salesOf(address), codesOf(address)]).then(
      ([sales, codes]) => { if (live) setRows({ sales, codes }); },
      (error) => console.warn('[arcade] sales could not be read', error),
    );
    load();
    const stop = subscribeArcade(load);
    return () => { live = false; stop(); };
  }, [address]);

  const copy = useCallback(async (codes: CopyCode[]) => {
    const text = codes.map(({ code }) => code).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${count(codes.length, 'code')} copied.`);
    } catch { toast('Your browser did not allow copying. Select the codes below instead.'); }
  }, []);
  const make = async () => {
    try { await copy(await makeCodes(address, Number(many))); } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The codes could not be made.');
    }
  };

  if (!isForSale(game)) {
    return <p className="mt-6 text-sm text-foreground/60">{here ? 'This device gives your game out while SWARM is open, and so does everybody who has played it.' : 'Your game is on the device you added it from.'}</p>;
  }
  if (!here) return <p className="mt-6 text-sm text-foreground/60">Copies and codes are on the device you added this game from. That device has to be online to sell it. To sell from here instead, edit the game and add its files again. Sales and codes from the other device don't move along.</p>;
  if (!rows) return null;
  const { sales, codes } = rows;
  const swarm = sales.filter(({ how }) => how === 'swarm').length;
  const open = codes.filter(({ usedBy }) => !usedBy);
  return (
    <section aria-label="Sales" className="mt-6 space-y-3 rounded-md border border-border p-4">
      <h3 className="text-sm font-medium">Sales</h3>
      <p className="text-sm">{count(sales.length, 'copy', 'copies')} handed out: {count(swarm, 'copy', 'copies')} for SWARM and {count(sales.length - swarm, 'copy', 'copies')} for a code.</p>
      <p className="text-xs text-foreground/60">Keep SWARM open on this device: buyers get the game straight from here. SWARM payments go to your wallet in full.</p>
      <h4 className="text-sm font-medium">Copy codes</h4>
      <p className="text-sm text-foreground/70">A code is one copy. Send one to everybody who pays you in dollars, or give some away. Each code works once.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Input type="number" aria-label="How many codes" min={1} max={MAX_CODES_AT_ONCE} className="w-20" value={many} onChange={(event) => setMany(event.target.value)} />
        <Button type="button" variant="secondary" onClick={() => void make()}>Make and copy codes</Button>
        {open.length > 0 && <Button type="button" variant="ghost" onClick={() => void copy(open)}>Copy all {open.length} unused</Button>}
      </div>
      {open.length > 0 && <pre aria-label="Unused codes" className="max-h-40 select-text overflow-y-auto rounded-md bg-muted p-2 text-xs">{open.map(({ code }) => code).join('\n')}</pre>}
      {codes.length > open.length && <p className="text-xs text-foreground/60">{count(codes.length - open.length, 'code')} used.</p>}
    </section>
  );
}
