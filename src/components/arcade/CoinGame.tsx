import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Coins } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { arcadePath } from '@/lib/arcade/arcadePath';
import { getPlayer, saveBest, subscribeArcade, type Player } from '@/lib/arcade/arcadeStore';
import { buyCoins, COIN_PACKS, coinsPrice, coinWord, insertCoin } from '@/lib/arcade/coins';
import type { HouseGame } from '@/lib/arcade/house';
import type { VaultCurrency, VaultPrice } from '@/lib/blockchain/vaultSale';
import { canUseMemberFeatures, guestSignupHref } from '@/lib/preview/guestAccess';
import { GamePlayer } from './GamePlayer';

const PRICE_MS = 60_000;

function usePlayer(me: string | undefined): Player | null {
  const [player, setPlayer] = useState<Player | null>(null);
  useEffect(() => {
    setPlayer(null);
    if (!me) return;
    let live = true;
    const load = () => void getPlayer(me).then((next) => { if (live) setPlayer(next); }, (error) => console.warn('[arcade] coins could not be read', error));
    load();
    const stop = subscribeArcade(load);
    return () => { live = false; stop(); };
  }, [me]);
  return player;
}

/** What a game says when it is over. It runs in the sandbox, so its score is only kept as this account's own best. */
function scoreOf(said: string): number | null {
  try {
    const { over, score } = JSON.parse(said) ?? {};
    return over === true && Number.isSafeInteger(score) && score >= 0 ? score : null;
  } catch { return null; }
}

/** One of the house's machines: a coin in, one game out. */
export function CoinGame({ game }: { game: HouseGame }) {
  const { user } = useAuth();
  const me = user?.id;
  const player = usePlayer(me);
  /** Which game this is since the machine was opened, and how it ended. */
  const [turn, setTurn] = useState<{ n: number; html: string; over?: true; score?: number } | null>(null);
  const [starting, setStarting] = useState(false);
  /** Whether the player is still at the machine: it may take a while to start. */
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const [problem, setProblem] = useState<string | null>(null);
  const best = player?.best[game.id] ?? 0;

  const play = async () => {
    setStarting(true);
    setProblem(null);
    try {
      // The coin goes in once the game is here, so a bad connection costs nothing.
      const html = await game.load().catch(() => { throw new Error('The game could not be loaded. Check your connection and try again. Your coin is still yours.'); });
      if (!here.current) return;
      const giveBack = await insertCoin();
      if (!giveBack) throw new Error('You have no coins left.');
      if (!here.current) { await giveBack(); return; }
      setTurn((last) => ({ n: (last?.n ?? 0) + 1, html }));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The game could not be started.');
    } finally { setStarting(false); }
  };
  const end = (score?: number) => {
    setTurn((now) => now && (now.over ? now : { ...now, over: true, score }));
    if (me && score) void saveBest(me, game.id, score).catch((error) => console.warn('[arcade] a best score could not be kept', error));
  };

  if (!canUseMemberFeatures(user)) {
    return <p className="text-sm">The machines take coins, which are bought with Credits or SWARM. <a className="text-primary underline-offset-4 hover:underline" href={guestSignupHref(arcadePath(game.id))}>Sign up or sign in</a> to play.</p>;
  }
  const slot = <CoinSlot coins={player?.coins} again={!!turn} starting={starting} problem={problem} onPlay={() => void play()} />;
  return (
    <div className="space-y-3">
      {best > 0 && <p className="text-sm">Your best score: <span className="font-semibold tabular-nums">{best.toLocaleString()}</span></p>}
      {!turn && slot}
      {turn && (
        <GamePlayer
          key={turn.n} ownPad title={game.title} html={turn.html} onClose={() => { setTurn(null); setProblem(null); }}
          frame={{
            hosted: { result: JSON.stringify({ show: { best } }), onInput: (said) => { const score = scoreOf(said); if (score !== null) end(score); }, onRestart: () => {} },
            // Android offers to open the page again, and that takes another coin.
            onClosed: () => { end(); setTurn((now) => now && { ...now, html: '' }); },
          }}
        >
          {turn.over && <GameOver score={turn.score} best={best}>{slot}</GameOver>}
        </GamePlayer>
      )}
    </div>
  );
}

function GameOver({ score, best, children }: { score?: number; best: number; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  // Keys go to the game until now. The coin slot can't be pressed by one still held down.
  useEffect(() => { box.current?.focus(); }, []);
  return (
    <div className="absolute inset-x-0 bottom-0 flex justify-center p-3">
      <section ref={box} tabIndex={-1} aria-label="Game over" className="w-full max-w-md space-y-3 rounded-lg border border-border bg-background p-4 shadow-xl outline-none">
        <h3 role="status" className="text-lg font-semibold">
          Game over{score !== undefined && <>: <span className="tabular-nums">{score.toLocaleString()}</span>{score > 0 && score >= best && ', your best yet'}</>}
        </h3>
        {children}
      </section>
    </div>
  );
}

function CoinSlot({ coins, again, starting, problem, onPlay }: { coins: number | undefined; again: boolean; starting: boolean; problem: string | null; onPlay: () => void }) {
  const [count, setCount] = useState<number>(COIN_PACKS[1]);
  const [prices, setPrices] = useState<Record<number, VaultPrice> | null>(null);
  const [paying, setPaying] = useState<VaultCurrency | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const ask = () => void Promise.all(COIN_PACKS.map(async (n) => [n, await coinsPrice(n)] as const))
      .then((all) => { if (live) setPrices(Object.fromEntries(all)); }, () => { if (live) setRefused('The price of coins could not be read. Try again in a moment.'); });
    ask();
    // The price in Credits follows the Market.
    const timer = window.setInterval(ask, PRICE_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, []);
  const price = prices?.[count];
  const buy = async (currency: VaultCurrency) => {
    if (!price) return;
    setPaying(currency);
    setRefused(null);
    try { await buyCoins(count, currency, price); } catch (error) { setRefused(error instanceof Error ? error.message : 'The payment was not made.'); } finally { setPaying(null); }
  };
  const said = problem ?? refused;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" className="gap-1" disabled={!coins || starting || !!paying} onClick={onPlay}>
          <Coins className="h-4 w-4" aria-hidden />{starting ? 'Starting…' : again ? 'Play again for 1 coin' : 'Insert 1 coin and play'}
        </Button>
        <p role="status" className="text-sm">{coins === undefined ? 'Counting your coins…' : coins ? `You have ${coinWord(coins)}.` : 'You have no coins yet.'}</p>
      </div>
      <fieldset className="space-y-2 rounded-md border border-border p-3">
        <legend className="px-1 text-sm font-medium">Buy coins</legend>
        <div className="flex flex-wrap gap-2">
          {COIN_PACKS.map((n) => (
            <Button key={n} type="button" size="sm" variant={n === count ? 'secondary' : 'outline'} aria-pressed={n === count} disabled={!!paying} onClick={() => setCount(n)}>{coinWord(n)}</Button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={!price || !!paying} onClick={() => void buy('CREDITS')}>{paying === 'CREDITS' ? 'Paying…' : `Pay ${price ? price.credits.toLocaleString() : '…'} Credits`}</Button>
          <Button type="button" size="sm" disabled={!price || !!paying} onClick={() => void buy('SWARM')}>{paying === 'SWARM' ? 'Paying…' : `Pay ${price ? price.swarm.toLocaleString() : '…'} SWARM`}</Button>
        </div>
        <p className="text-xs text-foreground/60">What you pay goes into the Market Vault. Coins follow your account to your other devices and can't be turned back.</p>
      </fieldset>
      {said && <p role="alert" className="text-sm text-destructive">{said}</p>}
    </div>
  );
}
