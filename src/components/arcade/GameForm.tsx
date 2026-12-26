import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/useAuth';
import { ADD_GAME, arcadePath } from '@/lib/arcade/arcadePath';
import { makeCover, packGame } from '@/lib/arcade/gameFile';
import { BLURB_MAX, isCover, readListing, type ArcadeGame } from '@/lib/arcade/gameListing';
import { draftAsGame, publishGame, removeGame, type GameEntry } from '@/lib/arcade/publishGame';
import { canUseMemberFeatures, guestSignupHref } from '@/lib/preview/guestAccess';
import { SITE_TITLE_MAX } from '@/lib/sites/siteDocument';
import { listDrafts, type SiteDraft } from '@/lib/sites/siteDrafts';
import { listMySites, type SwarmSite } from '@/lib/sites/siteStore';
import { Cover } from './Cover';
import { GamePlayer } from './GamePlayer';
import { useFromTop } from './useFromTop';

interface GameFormProps {
  /** The game being changed; left out to add one. */
  game?: ArcadeGame;
  onDone: (address: string) => void;
  onCancel: () => void;
  onRemoved?: () => void;
}

type Source = 'keep' | 'files' | 'draft' | 'page';
const SELECT = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';
const said = (error: unknown, otherwise: string) => (error instanceof Error && error.message ? error.message : otherwise);

/** Add a game to the arcade, or change one. */
export function GameForm(props: GameFormProps) {
  const { user } = useAuth();
  const { game, onCancel } = props;
  const top = useRef<HTMLDivElement>(null);
  useFromTop(top);
  return (
    <div ref={top} className="space-y-4">
      <button type="button" onClick={onCancel} className="inline-flex items-center gap-1 text-sm text-foreground/70 hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> {game ? 'Back to the game' : 'All games'}
      </button>
      <h2 className="text-lg font-semibold">{game ? `Edit ${game.title}` : 'Add your game'}</h2>
      {user && canUseMemberFeatures(user) ? <Fields key={user.id} me={user.id} {...props} /> : (
        <p className="text-sm">Adding a game needs an account, so that people know whose it is and payments reach you. <a className="text-primary underline-offset-4 hover:underline" href={guestSignupHref(arcadePath(ADD_GAME))}>Create one</a></p>
      )}
    </div>
  );
}

/** The author's pages that aren't games, and their drafts that can run by themselves. */
function useOwnPages(me: string) {
  const [pages, setPages] = useState<SwarmSite[]>([]);
  const [drafts, setDrafts] = useState<SiteDraft[]>([]);
  useEffect(() => {
    let live = true;
    listMySites().then((sites) => { if (live) setPages(sites.filter((site) => !readListing(site.content))); }, (error) => console.warn('[arcade] pages could not be listed', error));
    listDrafts(me).then((found) => { if (live) setDrafts(found.filter((draft) => !draft.hosted)); }, (error) => console.warn('[arcade] drafts could not be listed', error));
    return () => { live = false; };
  }, [me]);
  return { pages, drafts };
}

const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="block space-y-1">
    <span className="block text-sm font-medium">{label}</span>
    {children}
    {hint && <span className="block text-xs text-foreground/60">{hint}</span>}
  </label>
);

const Choice = ({ name, checked, onPick, children }: { name: string; checked: boolean; onPick: () => void; children: ReactNode }) => (
  <label className="flex items-center gap-2 text-sm">
    <input type="radio" name={name} checked={checked} onChange={onPick} className="accent-primary" />{children}
  </label>
);

function Fields({ me, game, onDone, onRemoved }: GameFormProps & { me: string }) {
  const { pages, drafts } = useOwnPages(me);
  const [title, setTitle] = useState(game?.title ?? '');
  const [blurb, setBlurb] = useState(game?.blurb ?? '');
  const [cover, setCover] = useState(game?.cover ?? '');
  const [source, setSource] = useState<Source>(game ? game.page ? 'page' : 'keep' : 'files');
  const [packed, setPacked] = useState<{ html: string; missing: string[] } | null>(null);
  const [draftId, setDraftId] = useState('');
  const [page, setPage] = useState(game?.page ?? '');
  const [demo, setDemo] = useState(game?.demo ?? '');
  const [forSale, setForSale] = useState(!!game && (game.priceSwarm !== undefined || !!game.cash));
  const [swarm, setSwarm] = useState(game?.priceSwarm?.toString() ?? '');
  const [dollars, setDollars] = useState(game?.cash?.price ?? '');
  const [shop, setShop] = useState(game?.cash?.url ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [trial, setTrial] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  /** A page everybody can open can't be sold. */
  const sells = forSale && source !== 'page';
  const wasFree = !!game && game.priceSwarm === undefined && !game.cash;

  const attempt = async (work: () => Promise<void>, otherwise: string) => {
    setProblem(null);
    setBusy(true);
    try { await work(); } catch (error) { setProblem(said(error, otherwise)); } finally { setBusy(false); }
  };

  const pickFiles = (list: FileList | null) => {
    if (!list?.length) return;
    const files = [...list];
    void attempt(async () => { setPacked(null); setPacked(await packGame(files)); }, 'Those files could not be read.');
  };
  const pickCover = (file: File | undefined) => {
    if (file) void attempt(async () => setCover(await makeCover(file, isCover)), 'That picture could not be read.');
  };

  /** The game as one page, or undefined when it stays as it is or is a published page. */
  const gameHtml = async (): Promise<string | undefined> => {
    if (source === 'files') {
      if (!packed) throw new Error('Pick the files of your game.');
      return packed.html;
    }
    if (source === 'draft') {
      const draft = drafts.find(({ id }) => id === draftId);
      if (!draft) throw new Error('Pick a draft.');
      return draftAsGame(draft);
    }
    return undefined;
  };

  const save = () => attempt(async () => {
    if (sells && !swarm.trim() && !dollars.trim()) throw new Error('Enter a price in SWARM, in dollars, or both.');
    if (source === 'page' && !page) throw new Error('Pick one of your published pages.');
    const entry: GameEntry = {
      ...(game && { address: game.address }), title, blurb, cover, html: await gameHtml(),
      ...(source === 'page' && { page }),
      ...(sells && swarm.trim() && { priceSwarm: Number(swarm) }),
      ...(sells && dollars.trim() && { cash: { price: dollars.trim(), url: shop.trim() } }),
      ...(demo && { demo }),
    };
    const address = await publishGame(entry);
    toast.success(game ? `${title.trim()} is updated.` : `${title.trim()} is in the arcade.`);
    onDone(address);
  }, 'The game could not be added.');

  const takeOut = () => attempt(async () => {
    await removeGame(game!.address);
    toast.success(`${game!.title} is out of the arcade.`);
    onRemoved?.();
  }, 'The game could not be taken out.');

  const canTry = (source === 'files' && packed) || (source === 'draft' && draftId);
  const demos = useMemo(() => pages.filter(({ address }) => address !== page), [pages, page]);

  return (
    <form className="max-w-xl space-y-5" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Field label="Name"><Input required maxLength={SITE_TITLE_MAX} value={title} onChange={(event) => setTitle(event.target.value)} /></Field>
      <Field label="What is it about?" hint="Say how to play it, too.">
        <Textarea maxLength={BLURB_MAX} rows={3} value={blurb} onChange={(event) => setBlurb(event.target.value)} />
      </Field>

      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">The game</legend>
        {game && !game.page && <Choice name="source" checked={source === 'keep'} onPick={() => setSource('keep')}>Keep it as it is</Choice>}
        <Choice name="source" checked={source === 'files'} onPick={() => setSource('files')}>Files from this device</Choice>
        <Choice name="source" checked={source === 'draft'} onPick={() => setSource('draft')}>A draft from the site editor</Choice>
        <Choice name="source" checked={source === 'page'} onPick={() => setSource('page')}>A page I published, given away free</Choice>
        {source === 'files' && (
          <div className="space-y-2 rounded-md border border-border p-3">
            <p className="text-sm text-foreground/70">A game here is a web page. Pick its HTML file with the scripts, pictures and sounds it uses, or the whole folder. Most game makers have a web or HTML5 export.</p>
            <Field label="Files"><Input type="file" multiple onChange={(event) => pickFiles(event.target.files)} /></Field>
            <Field label="Or a folder"><Input type="file" {...{ webkitdirectory: '' }} onChange={(event) => pickFiles(event.target.files)} /></Field>
            {packed && <p role="status" className="text-sm text-primary">Packed into one page of {Math.max(1, Math.round(packed.html.length / 1024)).toLocaleString()} KB.</p>}
            {!!packed?.missing.length && <p className="break-words text-sm text-destructive">The page also names these files, which you did not pick: {packed.missing.slice(0, 8).join(', ')}{packed.missing.length > 8 && ' and more'}.</p>}
          </div>
        )}
        {source === 'draft' && (drafts.length ? (
          <select aria-label="Draft" className={SELECT} value={draftId} onChange={(event) => setDraftId(event.target.value)}>
            <option value="">Pick a draft</option>
            {drafts.map(({ id, name, content }) => <option key={id} value={id}>{content.title || name || 'Untitled'}</option>)}
          </select>
        ) : <p className="text-sm text-foreground/60">You have no drafts. You can write a game in the site editor, on the Sites page.</p>)}
        {source === 'page' && (pages.length ? (
          <select aria-label="Published page" className={SELECT} value={page} onChange={(event) => setPage(event.target.value)}>
            <option value="">Pick a page</option>
            {pages.map(({ address, content }) => <option key={address} value={address}>{content.title}</option>)}
          </select>
        ) : <p className="text-sm text-foreground/60">You have no published pages. This is also the way to add a game with a Page Vault: publish it first.</p>)}
        {canTry && <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void attempt(async () => setTrial(await gameHtml() ?? null), 'The game could not be started.')}>Try it as players will</Button>}
        <p className="text-xs text-foreground/60">Games run cut off from the internet and can't save anything between visits. With everything inside, a game can be about 1.5 MB.</p>
      </fieldset>

      <div className="flex items-end gap-3">
        <Cover cover={cover} className="w-28 shrink-0 rounded-md" />
        <div className="min-w-0 flex-1"><Field label="Picture for the cabinet"><Input type="file" accept="image/*" onChange={(event) => pickCover(event.target.files?.[0])} /></Field></div>
        {cover && <Button type="button" size="sm" variant="ghost" onClick={() => setCover('')}>Remove</Button>}
      </div>

      <fieldset className="space-y-2" disabled={source === 'page'}>
        <legend className="mb-1 text-sm font-medium">Price</legend>
        <Choice name="price" checked={!sells} onPick={() => setForSale(false)}>Free for everybody</Choice>
        <Choice name="price" checked={sells} onPick={() => setForSale(true)}>For sale</Choice>
        {!sells && <p className="text-xs text-foreground/60">Players pass a free game on to each other, so it can't be called back later.</p>}
        {sells && (
          <div className="space-y-3 rounded-md border border-border p-3">
            {wasFree && <p className="text-sm">This game was free until now. Whoever has it keeps it.</p>}
            <Field label="Price in SWARM" hint="It all goes to your wallet, and the copy follows by itself.">
              <Input inputMode="decimal" placeholder="25" value={swarm} onChange={(event) => setSwarm(event.target.value)} />
            </Field>
            <Field label="Price in dollars">
              <Input inputMode="decimal" placeholder="4.99" value={dollars} onChange={(event) => setDollars(event.target.value)} />
            </Field>
            {dollars.trim() && (
              <Field label="Where people pay" hint="Your own checkout or shop, such as a Stripe, PayPal, Ko-fi or itch.io page. SWARM never handles the dollars: send every buyer a copy code, which you make here once the game is added.">
                <Input inputMode="url" placeholder="https://" value={shop} onChange={(event) => setShop(event.target.value)} />
              </Field>
            )}
            <p className="text-xs text-foreground/60">Copies leave only from this device, so keep SWARM open on it to sell. A buyer who has a copy could pass the files on, as with any game without a lock.</p>
          </div>
        )}
      </fieldset>

      {demos.length > 0 && (
        <Field label="Demo" hint="A published page of yours that people can try first.">
          <select className={SELECT} value={demo} onChange={(event) => setDemo(event.target.value)}>
            <option value="">No demo</option>
            {demos.map(({ address, content }) => <option key={address} value={address}>{content.title}</option>)}
          </select>
        </Field>
      )}

      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={busy}>{busy ? 'One moment…' : game ? 'Save changes' : 'Put it in the arcade'}</Button>
        {game && (leaving ? (
          <>
            <span className="text-sm">Take it out for everybody? Players keep the copies they have.</span>
            <Button type="button" variant="destructive" disabled={busy} onClick={() => void takeOut()}>Take it out</Button>
            <Button type="button" variant="ghost" onClick={() => setLeaving(false)}>Keep it</Button>
          </>
        ) : <Button type="button" variant="ghost" onClick={() => setLeaving(true)}>Take it out of the arcade</Button>)}
      </div>
      {trial && <GamePlayer title={title || 'Your game'} html={trial} onClose={() => setTrial(null)} />}
    </form>
  );
}
