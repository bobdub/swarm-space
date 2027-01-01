/**
 * InfinityStudio — where Infinity paints. The member lets it, looks at each
 * picture first, and decides what is kept (`artStudio.ts`).
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, Brush, Check, GraduationCap, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { LabPictureThumb } from '@/components/world/LabPictureView';
import { ArtEvolutionChart } from './ArtEvolutionChart';
import { TeachInfinity } from './TeachInfinity';
import { MAX_TAUGHT, drawingsFor, promptsOf } from '@/lib/brain/art/artLessons';
import {
  MADE_BY, MAX_TOPIC, SELF_TURN, discardWaiting, earlierPictures, forgetArt, forgetPrompt, getArtState, keepWaiting,
  learnEarlierPictures, paintNext, setArtOn, setLearnAll, subscribeArt, whyQuiet, type Quiet,
} from '@/lib/brain/art/artStudio';
import { weights } from '@/lib/brain/art/artMemory';
import { hydrateMintedPrefabs, subscribeMintedPrefabs, type MintedRecord } from '@/lib/remix/mintedPrefabsStore';
import { useToast } from '@/hooks/use-toast';

const QUIET: Record<Quiet, string> = {
  guest: 'Infinity paints for members. Create an account to let it.',
  off: 'Infinity is not painting. Turn it on to let it learn and paint.',
  shy: 'Your node is shy, so Infinity learns and paints nothing. You can change that with Shy Node in the node dashboard.',
  muted: 'You turned Infinity off in the Brain chat, so it paints nothing. Turn it on there first.',
};

/** `onBack` shows a way back, when it is opened inside the builder panel. */
export function InfinityStudio({ onBack }: { onBack?: () => void } = {}) {
  const { toast } = useToast();
  const state = useSyncExternalStore(subscribeArt, getArtState, getArtState);
  const [topic, setTopic] = useState('');
  const [mints, setMints] = useState<MintedRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [teaching, setTeaching] = useState(false);
  useEffect(() => {
    void hydrateMintedPrefabs();
    return subscribeMintedPrefabs(setMints);
  }, []);
  const quiet = useSyncExternalStore(subscribeArt, whyQuiet, whyQuiet);
  const earlier = useMemo(() => (quiet || !state.on ? [] : earlierPictures(mints)), [mints, state, quiet]);
  const share = weights(state.memory);
  const { waiting } = state;
  const prompts = useMemo(() => promptsOf(state.taught), [state.taught]);

  const paint = () => {
    if (!paintNext(topic)) toast({ title: 'No picture this time', description: drawingsFor(state.taught, topic).length
      ? 'Everything Infinity tried came too close to your own drawing. Teach it another one of these, or one with more lines.'
      : 'Nothing Infinity tried was worth showing. Try another topic.' });
  };
  const keep = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const rec = await keepWaiting();
      if (rec) toast({ title: 'Picture kept', description: "It is in the Builder's Lab tab. Pick it there and tap one of your walls to hang it." });
    } catch (err) {
      toast({ title: 'Could not keep the picture', description: err instanceof Error ? err.message : 'Unknown error', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Infinity's studio" className="grid gap-4 md:grid-cols-2" data-testid="infinity-studio">
      <div className="flex flex-col gap-3">
        {onBack && (
          <Button type="button" size="sm" variant="ghost" onClick={onBack} className="h-7 w-fit gap-1 text-[11px]" aria-label="Back to your Lab creations" data-testid="infinity-back">
            <ArrowLeft className="h-3.5 w-3.5" />Back
          </Button>
        )}
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={state.on} disabled={quiet === 'guest'} onCheckedChange={setArtOn} aria-label="Let Infinity learn and paint" />
          Let Infinity learn from my pictures and paint
        </label>
        {state.on && (
          <label className="flex items-center gap-3 text-sm">
            <Switch checked={state.learnAll} disabled={!!quiet} onCheckedChange={setLearnAll} aria-label="Learn from anything I paint" data-testid="infinity-learn-all" />
            <span>Learn from anything I paint <span className="block text-xs text-muted-foreground">Items, tools and rods you finish in the Main Brain too, not only pictures.</span></span>
          </label>
        )}
        {quiet
          ? <p className="text-xs text-muted-foreground" role="status">{QUIET[quiet]}</p>
          : teaching ? (
            <TeachInfinity start={topic} onDone={(prompt) => { setTeaching(false); if (prompt) setTopic(prompt); }} />
          ) : (
            <div role="form" aria-label="Ask for a picture" className="flex flex-wrap gap-2">
              <Input
                value={topic}
                maxLength={MAX_TOPIC}
                onChange={(e) => setTopic(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') paint(); }}
                placeholder="A mood, or something you taught"
                aria-label="Topic"
                className="h-9 w-auto min-w-[9rem] flex-1 text-sm"
              />
              <Button type="button" size="sm" onClick={paint} className="h-9 gap-1" data-testid="infinity-paint">
                <Brush className="h-4 w-4" />{waiting ? 'Paint another' : 'Paint'}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setTeaching(true)} className="h-9 gap-1" data-testid="infinity-teach-now">
                <GraduationCap className="h-4 w-4" />Teach now
              </Button>
              {prompts.length > 0 && (
                <ul className="flex basis-full flex-wrap gap-1" aria-label="What you taught" data-testid="infinity-taught">
                  {prompts.map((p) => (
                    <li key={p.prompt} className="inline-flex max-w-full items-center rounded-full border border-border/50 bg-muted/30 text-xs">
                      <button type="button" onClick={() => setTopic(p.prompt)} title="Use as the topic" className="truncate py-1 pl-2.5">
                        {p.prompt}{p.drawings > 1 ? ` · ${p.drawings}` : ''}
                      </button>
                      <button type="button" onClick={() => forgetPrompt(p.prompt)} aria-label={`Forget ${p.prompt}`} className="p-1.5 text-muted-foreground hover:text-foreground">
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

        {waiting && !quiet && !teaching && (
          <figure className="rounded-md border border-border/40 bg-background/40 p-3" data-testid="infinity-waiting">
            <LabPictureThumb picture={waiting.picture} size={900} className="h-auto w-full rounded-sm" />
            <figcaption className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="min-w-0 break-words">{waiting.title} <span className="text-muted-foreground">· {MADE_BY}</span></span>
              <span className="flex gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={discardWaiting} className="gap-1"><X className="h-4 w-4" />Throw away</Button>
                <Button type="button" size="sm" disabled={busy} onClick={() => { void keep(); }} className="gap-1" data-testid="infinity-keep"><Check className="h-4 w-4" />Keep</Button>
              </span>
            </figcaption>
            <p className="mt-1 text-xs text-muted-foreground">Only you can see it. Kept, everyone gets it with its title, like any Lab picture. It costs no materials.</p>
          </figure>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold">How it evolves</h2>
        <p className="text-xs text-muted-foreground" data-testid="infinity-learned">
          Learned from {state.memory.humans} of your pictures. Its style is {Math.round(share.human * 100)}% yours, {Math.round(share.self * 100)}% its own
          and {100 - Math.round(share.human * 100) - Math.round(share.self * 100)}% how it started.
        </p>
        {earlier.length > 0 && (
          <Button type="button" size="sm" variant="outline" className="w-fit" onClick={() => { learnEarlierPictures(); }} data-testid="infinity-earlier">
            Learn from my {earlier.length} earlier {earlier.length === 1 ? 'picture' : 'pictures'}
          </Button>
        )}
        <ArtEvolutionChart log={state.log} />
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">What it learns, and what it doesn't</summary>
          <div className="mt-2 flex flex-col gap-2">
            <p>It learns from pictures you finish with Hang in the Main Brain: where the ink is, which way lines run, how they bend and which materials meet. It keeps these numbers on this device, never the picture, and sends them to nobody.</p>
            <p>Teach now, and a name you give a drawing in the Lab, are different: it keeps the lines of that drawing with its words, also on this device only. Ask for those words and it paints a remix, never a copy: other proportions, paints and marks, and a mix of two drawings once it has more than one. It remembers up to {MAX_TAUGHT} such drawings.</p>
            <p>It never looks at drawings you clear, drawings for a project, or other people's pictures. Every {SELF_TURN}th picture of its own may teach it too, if you keep it.</p>
            <p>A topic you haven't taught sets the mood of a pattern.</p>
            {state.log.length > 0 && (
              <Button type="button" size="sm" variant="outline" className="w-fit" onBlur={() => setSure(false)} onClick={() => { if (sure) forgetArt(); setSure(!sure); }}>
                {sure ? 'Press again to forget everything' : 'Forget what it learned'}
              </Button>
            )}
          </div>
        </details>
      </div>
    </section>
  );
}
