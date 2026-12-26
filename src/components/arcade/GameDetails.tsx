import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ExternalLink, Loader2, Pencil, Play } from 'lucide-react';
import { CopyLinkButton } from '@/components/av/CopyLinkButton';
import { SiteMenu } from '@/components/sites/SiteMenu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/useAuth';
import { gameUrl } from '@/lib/arcade/arcadePath';
import { dropReceipt, saveReceipt } from '@/lib/arcade/arcadeStore';
import { hasPaid, payForGame, readCode } from '@/lib/arcade/arcadeSales';
import { useArcadeGames } from '@/lib/arcade/arcadeGames';
import type { CopiedGame, LinkState } from '@/lib/arcade/copyLink';
import { isForSale, isGameAddress, priceLine, type ArcadeGame } from '@/lib/arcade/gameListing';
import type { HouseGame } from '@/lib/arcade/house';
import { loadOrCreateNodeId } from '@/lib/p2p/nodeIdentity';
import { canUseMemberFeatures, guestSignupHref } from '@/lib/preview/guestAccess';
import { isPinned } from '@/lib/sites/siteStore';
import { loadSite } from '@/lib/sites/siteSync';
import { Cover } from './Cover';
import { GameForm } from './GameForm';
import { GamePlayer, PagePlayer } from './GamePlayer';
import { GameSales } from './GameSales';
import { useFromTop } from './useFromTop';
import { useCopyLink, usePlayable, useReceipts } from './useGameCopy';

const Back = ({ onBack }: { onBack: () => void }) => (
  <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm text-foreground/70 hover:text-foreground">
    <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> All games
  </button>
);

function Layout({ title, by, price, blurb, cover, onBack, menu, children }: {
  title: string; by: string; price: string; blurb?: string; cover?: string; onBack: () => void; menu?: ReactNode; children: ReactNode;
}) {
  const top = useRef<HTMLElement>(null);
  useFromTop(top);
  return (
    <article ref={top} className="space-y-4">
      <Back onBack={onBack} />
      <div className="grid gap-4 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
        <Cover cover={cover} className="max-h-56 w-full rounded-md" />
        <div className="space-y-3">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <h2 className="break-words text-xl font-semibold">{title}</h2>
              <p className="truncate text-sm text-foreground/60">by {by}</p>
              <p className="text-sm font-medium text-primary">{price}</p>
            </div>
            {menu}
          </div>
          {blurb && <p className="whitespace-pre-line break-words text-sm">{blurb}</p>}
          {children}
        </div>
      </div>
    </article>
  );
}

const PlayButton = ({ onPlay, children = 'Play' }: { onPlay: () => void; children?: string }) => (
  <Button type="button" className="gap-1" onClick={onPlay}><Play className="h-4 w-4" aria-hidden />{children}</Button>
);

export function HouseDetails({ game, playNow = false, onBack }: { game: HouseGame; playNow?: boolean; onBack: () => void }) {
  const [playing, setPlaying] = useState(playNow);
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!playing || html) return;
    let live = true;
    setFailed(false);
    game.load().then((next) => { if (live) setHtml(next); }, () => { if (live) { setFailed(true); setPlaying(false); } });
    return () => { live = false; };
  }, [playing, html, game]);
  return (
    <Layout title={game.title} by="The house" price="Free" blurb={game.blurb} cover={game.cover} onBack={onBack}>
      <PlayButton onPlay={() => setPlaying(true)} />
      {failed && <p role="alert" className="text-sm text-destructive">The game could not be loaded. Check your connection and try again.</p>}
      {playing && <GamePlayer title={game.title} html={html} onClose={() => setPlaying(false)} />}
    </Layout>
  );
}

export function GameDetails({ address, playNow, onBack }: { address: string; playNow?: boolean; onBack: () => void }) {
  const { user } = useAuth();
  const games = useArcadeGames();
  const game = games?.find((g) => g.address === address);
  const playable = usePlayable(address, user?.id);
  const receipt = useReceipts(user?.id).find((r) => r.game.address === address);
  /** What asking around for a game that isn't listed here yet came to. */
  const [found, setFound] = useState<'looking' | 'missing' | 'removed' | 'blocked' | 'other'>('looking');
  const [playing, setPlaying] = useState(false);
  const known = !!game;
  useEffect(() => {
    if (!games || known) return;
    if (!isGameAddress(address)) { setFound('missing'); return; }
    let live = true;
    setFound('looking');
    loadSite(address).then(
      // A page that is a game shows up in the list by itself, a moment later.
      (result) => { if (live) setFound(result.status === 'ok' ? 'other' : result.status === 'removed' || result.status === 'blocked' ? result.status : 'missing'); },
      () => { if (live) setFound('missing'); },
    );
    return () => { live = false; };
  }, [address, games, known]);

  if (game) return <Listed game={game} me={user?.id} member={canUseMemberFeatures(user)} playNow={playNow} onBack={onBack} />;
  if (playable) {
    const title = playable.title ?? 'Your game';
    return (
      <Layout title={title} by={playable.authorName || address.split('~')[1]} price="Yours" onBack={onBack} blurb="This game is no longer in the arcade. The copy on this device is still yours to play.">
        <PlayButton onPlay={() => setPlaying(true)} />
        {playing && <GamePlayer title={title} html={playable.html} onClose={() => setPlaying(false)} />}
      </Layout>
    );
  }
  if (receipt && games) return <Uncollected game={receipt.game} me={receipt.owner} onBack={onBack} />;
  return (
    <div className="space-y-4">
      <Back onBack={onBack} />
      <p role="status" className="py-10 text-center text-sm text-foreground/70">
        {!games || found === 'looking' ? 'Looking for this game…'
          : found === 'removed' ? 'Its author took this game out of the arcade.'
            : found === 'blocked' ? 'You blocked this game or its author. You can lift that on the Sites page.'
              : found === 'other' ? 'There is no game at this address.'
                : 'Nobody online has this game right now. It shows up here by itself once somebody who has it connects.'}
      </p>
    </div>
  );
}

/** Bought here, and out of the arcade before the copy came. Its author's device still gives it. */
function Uncollected({ game, me, onBack }: { game: CopiedGame; me: string; onBack: () => void }) {
  const author = game.authorName || game.authorId;
  const { state, wanted, begin, stop } = useCopyLink(game, me);
  const get = () => begin({ want: 'copy' });
  return (
    <Layout title={game.title} by={author} price="Bought" cover={game.cover} onBack={onBack} blurb={`This game is not in the arcade right now, and your copy hasn't arrived yet. ${author}'s device can still send it to you when it is online.`}>
      {!state && <Button type="button" onClick={get}>Get your copy</Button>}
      {state && <Progress state={state} author={author} wanted={wanted} paidWay onStop={stop} onAgain={get} />}
    </Layout>
  );
}

const shop = (url: string) => new URL(url).hostname;

function Listed({ game, me, member, playNow = false, onBack }: { game: ArcadeGame; me?: string; member: boolean; playNow?: boolean; onBack: () => void }) {
  const own = game.authorId === me;
  const author = game.authorName || game.authorId;
  const playable = usePlayable(game.address, me);
  /** Play as soon as there is something to play. */
  const [playing, setPlaying] = useState(playNow);
  const [trying, setTrying] = useState(false);
  const [editing, setEditing] = useState(false);
  const copied = useMemo(() => (game.copy ? game as CopiedGame : null), [game]);
  const link = useCopyLink(copied, me);
  const { state, begin } = link;
  const sale = isForSale(game);
  const free = !sale && !!copied;

  // A free game comes when somebody wants to play it.
  const wanted = free && playing && playable === null && !own;
  useEffect(() => { if (wanted && !state) begin({ want: 'copy' }); }, [wanted, state, begin]);

  if (editing) return <GameForm game={game} onDone={() => setEditing(false)} onCancel={() => setEditing(false)} onRemoved={onBack} />;

  const outdated = !!playable && !!copied && playable.hash !== copied.copy.hash;
  /** Has it from when it was free: that copy stays, and a version that is for sale has to be bought. */
  const upgrade = sale && outdated && playable.owner === null;
  const busy = !!state && state.step !== 'here' && state.step !== 'stopped';
  return (
    <>
      <Layout
        title={game.title} by={author} price={priceLine(game)} blurb={game.blurb} cover={game.cover} onBack={onBack}
        menu={<SiteMenu site={{ ...game, name: game.address.split('~')[0] }} pinned={isPinned(game.address)} />}
      >
        <div className="flex flex-wrap items-center gap-2">
          {(game.page || playable || free) && !(wanted && busy) && <PlayButton onPlay={() => setPlaying(true)} />}
          {game.demo && !playable && <Button type="button" variant="secondary" onClick={() => setTrying(true)}>Try the demo</Button>}
          <CopyLinkButton label="Share this game" hint="Copy this link to share the game" url={gameUrl(window.location.origin, game.address, `peer-${loadOrCreateNodeId()}`)} />
          {own && <Button type="button" variant="outline" className="gap-1" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" aria-hidden />Edit</Button>}
        </div>
        {free && !playable && !own && !state && (
          <p className="text-xs text-foreground/60">Playing fetches the game from {author} or anybody else who has it. They see your account and your network address, as with any peer.</p>
        )}
        {upgrade && <p className="text-sm">You have this game from when it was free, and can go on playing that. The new version is for sale.</p>}
        {outdated && !upgrade && !own && !busy && (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            {author} has changed this game. <Button type="button" size="sm" variant="secondary" onClick={() => begin({ want: 'copy' })}>Get the new version</Button>
          </p>
        )}
        {sale && (upgrade || !playable) && !own && copied && (member
          ? <Buy game={copied} author={author} link={link} />
          : <p className="text-sm">Buying needs an account. <a className="text-primary underline-offset-4 hover:underline" href={guestSignupHref(`/arcade/${game.address}`)}>Create one</a></p>)}
        {state && <Progress state={state} author={author} wanted={link.wanted} paidWay={sale} onStop={() => { link.stop(); setPlaying(false); }} onAgain={() => begin({ want: 'copy' })} />}
      </Layout>
      {own && copied && <GameSales game={game} here={!!playable} />}
      {playing && (game.page
        ? <PagePlayer title={game.title} address={game.page} onClose={() => setPlaying(false)} />
        : playable && <GamePlayer title={game.title} html={playable.html} onClose={() => setPlaying(false)} />)}
      {trying && game.demo && <PagePlayer title={`${game.title}: demo`} address={game.demo} onClose={() => setTrying(false)} />}
    </>
  );
}

function Progress({ state, author, wanted, paidWay, onStop, onAgain }: {
  state: LinkState; author: string; wanted: string | null; paidWay: boolean; onStop: () => void; onAgain: () => void;
}) {
  if (state.step === 'offered') return null;
  if (state.step === 'here') return <p role="status" className="text-sm text-primary">The game is on this device now.</p>;
  if (state.step === 'stopped') {
    const text = {
      code: 'That code doesn’t work for this game, or somebody has used it already.',
      different: 'What arrived isn’t the game its author signed, so it was thrown away.',
      storage: 'The game could not be saved on this device. Free some space and try again.',
      gone: `${author}'s device isn't giving out this version of the game right now.`,
    }[state.why];
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
        {text}{state.why !== 'code' && <Button type="button" size="sm" variant="outline" onClick={onAgain}>Try again</Button>}
      </p>
    );
  }
  const text = {
    looking: paidWay ? `Connecting to ${author}'s device. It has to be online.` : 'Looking for somebody who has this game…',
    settling: wanted === 'code' ? 'Checking your code…' : `Waiting for ${author}'s device to see your payment. This can take a minute.`,
    receiving: `Getting the game: ${state.step === 'receiving' ? Math.round(state.progress * 100) : 0}%`,
  }[state.step];
  return (
    <p role="status" className="flex flex-wrap items-center gap-2 text-sm">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />{text}
      <Button type="button" size="sm" variant="ghost" onClick={onStop}>Stop</Button>
    </p>
  );
}

const OFFER_FRESH_MS = 60_000;

/** The ways to get a copy. Money moves only once the author's device has said that it is there and sells the game. */
function Buy({ game, author, link }: { game: CopiedGame; author: string; link: ReturnType<typeof useCopyLink> }) {
  const { state, begin } = link;
  const [paid, setPaid] = useState(false);
  const [paying, setPaying] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const me = useAuth().user?.id;
  const refused = state?.step === 'stopped' && state.why === 'code';
  useEffect(() => { if (refused && me) void dropReceipt(game.address, me).catch(() => { /* it only offers to ask again */ }); }, [refused, me, game.address]);
  const [typing, setTyping] = useState(false);
  const [code, setCode] = useState('');
  useEffect(() => {
    let live = true;
    hasPaid(game.address).then((yes) => { if (live) setPaid(yes); }, () => { /* buying asks the ledger again */ });
    return () => { live = false; };
  }, [game.address]);

  if (state?.step === 'offered') {
    const { priceSwarm, at } = state;
    if (priceSwarm === null) return <p role="status" className="text-sm">{author} doesn't sell this game for SWARM any more. <Button type="button" size="sm" variant="ghost" onClick={link.stop}>Back</Button></p>;
    const pay = async () => {
      // Left open while this device slept, an offer may be long out of date.
      if (Date.now() - at > OFFER_FRESH_MS) { setProblem('Checking the price again. Press Pay once more in a moment.'); return; }
      setPaying(true);
      setProblem(null);
      try {
        // Kept first: a game can leave the arcade between the payment and the copy.
        if (me) await saveReceipt(me, game);
        await payForGame(game, priceSwarm);
        setPaid(true);
        link.fetch();
      } catch (error) {
        setProblem(error instanceof Error ? error.message : 'The payment was not made.');
        if (me) await hasPaid(game.address).then((yes) => (yes ? undefined : dropReceipt(game.address, me))).catch(() => { /* it only offers to ask again */ });
      } finally { setPaying(false); }
    };
    return (
      <div className="space-y-2 rounded-md border border-border p-3">
        <p className="text-sm">{author}'s device is ready to send you the game. {priceSwarm !== game.priceSwarm && 'The price has changed. '}All {priceSwarm.toLocaleString()} SWARM goes to {author}, and a payment can't be taken back.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={paying} onClick={() => void pay()}>{paying ? 'Paying…' : `Pay ${priceSwarm.toLocaleString()} SWARM`}</Button>
          <Button type="button" variant="ghost" disabled={paying} onClick={link.stop}>Cancel</Button>
        </div>
        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      </div>
    );
  }
  if (state && state.step !== 'stopped') return null;
  const use = () => {
    const good = readCode(code);
    if (!good) { setProblem('A copy code has 12 letters and digits, such as ABCD-EFGH-JK23.'); return; }
    setProblem(null);
    if (me) void saveReceipt(me, game).catch((error) => console.warn('[arcade] a receipt could not be kept', error));
    begin({ want: 'code', code: good });
  };
  return (
    <div className="space-y-2">
      {paid ? (
        <p className="flex flex-wrap items-center gap-2 text-sm">You paid for this game. <Button type="button" size="sm" onClick={() => begin({ want: 'copy' })}>Get your copy</Button></p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {game.priceSwarm !== undefined && <Button type="button" onClick={() => begin({ want: 'offer' })}>Buy for {game.priceSwarm.toLocaleString()} SWARM</Button>}
          {game.cash && (
            <Button asChild variant="secondary" className="gap-1">
              <a href={game.cash.url} target="_blank" rel="noopener noreferrer">Buy for ${game.cash.price} at {shop(game.cash.url)} <ExternalLink className="h-3.5 w-3.5" aria-hidden /></a>
            </Button>
          )}
        </div>
      )}
      {game.cash && !paid && <p className="text-xs text-foreground/60">That shop is {author}'s own. SWARM takes no part in the sale and can't refund it. {author} gives you a copy code to use here.</p>}
      {!paid && (typing ? (
        <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); use(); }}>
          <Input aria-label="Copy code" autoFocus autoComplete="off" autoCapitalize="characters" className="w-44" placeholder="ABCD-EFGH-JK23" value={code} onChange={(event) => setCode(event.target.value)} />
          <Button type="submit" variant="outline">Use code</Button>
        </form>
      ) : <button type="button" className="text-sm text-primary underline-offset-4 hover:underline" onClick={() => setTyping(true)}>I have a copy code</button>)}
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      <p className="text-xs text-foreground/60">The game comes straight from {author}'s device, which has to be online. {author} sees your account and your network address, as with any peer.</p>
    </div>
  );
}
