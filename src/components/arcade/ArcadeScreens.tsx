import { useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/useAuth';
import { ADD_GAME } from '@/lib/arcade/arcadePath';
import { useArcadeGames } from '@/lib/arcade/arcadeGames';
import { listBought, subscribeArcade, type GameCopy } from '@/lib/arcade/arcadeStore';
import { priceLine, type ArcadeGame } from '@/lib/arcade/gameListing';
import { HOUSE_GAMES, houseGame } from '@/lib/arcade/house';
import { Cover } from './Cover';
import { GameDetails, HouseDetails } from './GameDetails';
import { GameForm } from './GameForm';
import { useReceipts } from './useGameCopy';

interface ArcadeScreensProps {
  /** What is open: '' for every game, `add`, one of the house's games, or a game's address. */
  at: string;
  onGo: (at: string) => void;
  /** Start the game at once: for whoever walked up to its cabinet. The house's machines wait for a coin. */
  playNow?: boolean;
}

/** The arcade as screens, on its own page and over the room in the Brain. */
export function ArcadeScreens({ at, onGo, playNow }: ArcadeScreensProps) {
  const house = houseGame(at);
  if (at === ADD_GAME) return <GameForm onDone={onGo} onCancel={() => onGo('')} />;
  if (house) return <HouseDetails key={at} game={house} onBack={() => onGo('')} />;
  if (at) return <GameDetails key={at} address={at} playNow={playNow} onBack={() => onGo('')} />;
  return <AllGames onGo={onGo} />;
}

/** The bought games whose copies are on this device. */
function useBought(me: string | undefined): GameCopy[] {
  const [bought, setBought] = useState<GameCopy[]>([]);
  useEffect(() => {
    if (!me) { setBought([]); return; }
    let live = true;
    const load = () => void listBought(me).then((next) => { if (live) setBought(next); }, (error) => console.warn('[arcade] bought games could not be read', error));
    load();
    const stop = subscribeArcade(load);
    return () => { live = false; stop(); };
  }, [me]);
  return bought;
}

const has = (query: string, ...texts: string[]) => texts.some((text) => text.toLowerCase().includes(query));
const MANY = 8;

function AllGames({ onGo }: { onGo: (at: string) => void }) {
  const { user } = useAuth();
  const games = useArcadeGames();
  const bought = useBought(user?.id);
  const receipts = useReceipts(user?.id);
  const [typed, setTyped] = useState('');
  const query = typed.trim().toLowerCase();
  const { mine, others } = useMemo(() => {
    const found = (games ?? []).filter((g) => has(query, g.title, g.blurb, g.authorName));
    return { mine: found.filter((g) => g.authorId === user?.id), others: found.filter((g) => g.authorId !== user?.id) };
  }, [games, query, user?.id]);
  /** Bought, and no longer listed: the copy is still theirs to play, or to fetch. */
  const uncollected = receipts.filter((r) => !bought.some((copy) => copy.address === r.game.address)).map((r) => r.game);
  const gone = games ? [...bought, ...uncollected].filter((own) => !games.some((g) => g.address === own.address) && has(query, own.title, own.authorName)) : [];

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-dashed border-border p-4">
        <div className="min-w-0">
          <h2 className="text-sm font-medium">Made a game?</h2>
          <p className="text-sm text-foreground/70">Put it in the arcade. Give it away, or sell copies for SWARM or for dollars.</p>
        </div>
        <Button type="button" className="gap-1" onClick={() => onGo(ADD_GAME)}><Plus className="h-4 w-4" aria-hidden /> Add your game</Button>
      </section>
      {(games?.length ?? 0) > MANY && (
        <Input type="search" aria-label="Search the games" placeholder="Search the games" value={typed} onChange={(event) => setTyped(event.target.value)} />
      )}
      {mine.length > 0 && <Shelf heading="Your games">{mine.map((game) => <GameCard key={game.address} game={game} onGo={onGo} />)}</Shelf>}
      <Shelf heading="All games">
        {HOUSE_GAMES.filter((g) => has(query, g.title, g.blurb)).map((game) => (
          <Card key={game.id} title={game.title} by="The house" price="1 coin a game" cover={game.cover} onOpen={() => onGo(game.id)} />
        ))}
        {others.map((game) => <GameCard key={game.address} game={game} onGo={onGo} owned={bought.some((copy) => copy.address === game.address) || receipts.some((r) => r.sure && r.game.address === game.address)} />)}
      </Shelf>
      {gone.length > 0 && (
        <Shelf heading="Bought, no longer in the arcade">
          {gone.map((copy) => <Card key={copy.address} title={copy.title} by={copy.authorName} price="Yours" onOpen={() => onGo(copy.address)} />)}
        </Shelf>
      )}
      <p className="text-xs text-foreground/60">Members' games arrive from other people's devices, so more may show up while you are connected.</p>
    </div>
  );
}

const Shelf = ({ heading, children }: { heading: string; children: React.ReactNode }) => (
  <section aria-label={heading} className="space-y-2">
    <h2 className="text-sm font-medium">{heading}</h2>
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">{children}</ul>
  </section>
);

const GameCard = ({ game, owned, onGo }: { game: ArcadeGame; owned?: boolean; onGo: (at: string) => void }) => (
  <Card title={game.title} by={game.authorName || game.authorId} price={owned ? 'Yours' : priceLine(game)} cover={game.cover} onOpen={() => onGo(game.address)} />
);

const Card = ({ title, by, price, cover, onOpen }: { title: string; by: string; price: string; cover?: string; onOpen: () => void }) => (
  <li>
    <button type="button" onClick={onOpen} className="block w-full overflow-hidden rounded-md border border-border text-left hover:border-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
      <Cover cover={cover} />
      <span className="block p-2">
        <span className="block truncate text-sm font-medium">{title}</span>
        <span className="block truncate text-xs text-foreground/60">by {by}</span>
        <span className="block truncate text-xs font-medium text-primary">{price}</span>
      </span>
    </button>
  </li>
);
