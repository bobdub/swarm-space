// Dev preview tools tag JSX with data-* attributes; keep R3F from choking on them.
import '@/lib/three/devAttributeShield';
import { useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Minus, Plus } from 'lucide-react';
import { TopNavigationBar } from '@/components/TopNavigationBar';
import { BrainCanvasBoundary } from '@/components/brain/BrainCanvasBoundary';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { VaultView } from '@/hooks/useAdventureVault';
import { hasWebGLSupport } from '@/lib/brain/webglSupport';
import {
  cleanName, DM_STYLE, MAX_NAME_LENGTH, noSkills, pointsLeft, SKILLS, STYLE_IDS, STYLES, TOTAL_POINTS,
  type Character, type StyleId,
} from '@/lib/roleplay/character';
import { tableName, tableState, type OpenTable } from '@/lib/roleplay/tables';
import { cn } from '@/lib/utils';
import { CharacterToken } from './CharacterToken';
import { VaultPanel } from './VaultPanel';
import { StyleBadge } from './StyleBadge';

export function CharacterSetup({ saved, suggestedName, accountName, tables, roomId, linked, onPickRoom, seatedDm, vault, userId, onEnter }: {
  saved: Character | null;
  suggestedName: string;
  /** A member's username, which the character's name never replaces; null for a guest. */
  accountName: string | null;
  /** The games going on. */
  tables: readonly OpenTable[];
  /** The room of the game chosen; null for a new game. */
  roomId: string | null;
  /** The room of the game a link brought them to, which may not have been heard from yet. */
  linked: string | null;
  onPickRoom: (roomId: string | null) => void;
  /** The Dragon-Master already playing in the chosen game, if any. */
  seatedDm: string | null;
  /** Null for a guest, who has no wallet. */
  vault: VaultView | null;
  userId: string;
  /** Returns false when the game could not be opened. */
  onEnter: (character: Character, mic: boolean) => boolean;
}) {
  const [name, setName] = useState(saved?.name ?? suggestedName);
  const [style, setStyle] = useState<StyleId>(saved?.style ?? 'ninja');
  const [skills, setSkills] = useState(saved?.skills ?? noSkills);
  const [mic, setMic] = useState(true);
  const [failed, setFailed] = useState(false);
  const left = pointsLeft(skills);
  const master = style === DM_STYLE;
  const taken = master && !!seatedDm;
  const ready = !!cleanName(name) && (master ? !taken : left === 0);
  const games: Array<{ roomId: string | null; name: string; state: string }> = [
    ...tables.map((t) => ({ roomId: t.roomId, name: tableName(t), state: tableState(t) })),
    ...(linked && !tables.some((t) => t.roomId === linked) ? [{ roomId: linked, name: 'The game you were invited to', state: 'Waiting to hear from it' }] : []),
    { roomId: null, name: 'Start a new game', state: 'A game of your own. Others can join it from this list, or by your link.' },
  ];

  return (
    <div className="min-h-screen">
      <TopNavigationBar />
      <main className="mx-auto w-full max-w-3xl px-4 pb-12 pt-6">
        <h1 className="text-3xl font-semibold">Create your character</h1>
        <form
          className="mt-6 space-y-8"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) setFailed(!onEnter({ name: cleanName(name), style, skills: master ? noSkills() : skills }, mic));
          }}
        >
          {games.length > 1 && (
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Game</legend>
              <div className="grid gap-2">
                {games.map((g) => (
                  <label
                    key={g.roomId ?? ''}
                    className={cn(
                      'flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border p-2.5 focus-within:ring-2 focus-within:ring-ring',
                      g.roomId === roomId ? 'border-accent bg-card' : 'border-border hover:bg-card/60',
                    )}
                  >
                    <input type="radio" name="game" checked={g.roomId === roomId} onChange={() => onPickRoom(g.roomId)} className="sr-only" />
                    <span aria-hidden className={cn('h-3 w-3 shrink-0 rounded-full border', g.roomId === roomId ? 'border-accent bg-accent' : 'border-foreground/50')} />
                    <span className="min-w-0 text-sm font-medium">
                      <span className="block truncate">{g.name}</span>
                      <span className="block font-normal text-foreground/70">{g.state}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          <div className="space-y-2">
            <Label htmlFor="character-name">Character name</Label>
            <Input
              id="character-name"
              autoComplete="off"
              maxLength={MAX_NAME_LENGTH}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <p className="text-sm text-foreground/60">
              {accountName === null
                ? 'This also becomes your guest name.'
                : `Used only in this game. Your account stays ${accountName}.`}
            </p>
          </div>

          <div className="grid gap-5 sm:grid-cols-[1fr_12rem]">
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Style</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {STYLE_IDS.map((id) => {
                  const occupied = id === DM_STYLE && !!seatedDm;
                  return (
                  <label
                    key={id}
                    className={cn(
                      'flex items-center gap-2 rounded-xl border p-2.5 focus-within:ring-2 focus-within:ring-ring',
                      id === DM_STYLE && 'col-span-full border-gold/60 bg-gold/5',
                      occupied ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                      id === style ? 'bg-card' : 'border-border hover:bg-card/60',
                    )}
                    style={id === style ? { borderColor: STYLES[id].color } : undefined}
                  >
                    <input type="radio" name="style" value={id} checked={id === style} disabled={occupied} onChange={() => setStyle(id)} className="sr-only" />
                    <StyleBadge style={id} />
                    <span className="min-w-0 text-sm font-medium">
                      {STYLES[id].label}
                      {id === DM_STYLE && (
                        <span className="block font-normal text-foreground/70">
                          {occupied ? `Seat occupied by ${seatedDm}. Start a new game to run your own.` : 'Runs the game and tells the story. No skills needed.'}
                        </span>
                      )}
                    </span>
                  </label>
                  );
                })}
              </div>
            </fieldset>
            <TokenPreview style={style} />
          </div>

          {vault && (master || vault.filled) && (
            <div className="rounded-xl border border-gold/60 p-4"><VaultPanel view={vault} userId={userId} /></div>
          )}
          {!vault && master && <p className="text-sm text-foreground/70">Sign in to an account to add rewards from your wallet.</p>}

          {!master && <fieldset>
            <legend className="flex w-full items-baseline justify-between text-sm font-medium">
              Skills
              <span role="status" className={cn('font-normal', left === 0 ? 'text-accent' : 'text-foreground/70')}>
                {left === 0 ? `All ${TOTAL_POINTS} points spent` : `${left} of ${TOTAL_POINTS} points left`}
              </span>
            </legend>
            <p className="mt-1 text-sm text-foreground/60">Before each roll you can pick one of these to add its points.</p>
            <ul className="mt-2 grid gap-x-8 sm:grid-cols-2">
              {SKILLS.map((skill) => {
                const change = (by: number) => setSkills((s) => ({ ...s, [skill]: s[skill] + by }));
                return (
                  <li key={skill} className="flex min-h-12 items-center gap-2">
                    <span className="w-24 capitalize">{skill}</span>
                    <span aria-hidden className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                      <span
                        className="block h-full rounded-full"
                        style={{ width: `${(skills[skill] / TOTAL_POINTS) * 100}%`, backgroundColor: STYLES[style].color }}
                      />
                    </span>
                    <Button type="button" size="icon" variant="outline" aria-label={`Less ${skill}`} disabled={skills[skill] === 0} onClick={() => change(-1)}>
                      <Minus className="h-4 w-4" />
                    </Button>
                    <output aria-label={skill} className="w-6 text-center tabular-nums">{skills[skill]}</output>
                    <Button type="button" size="icon" variant="outline" aria-label={`More ${skill}`} disabled={left === 0} onClick={() => change(1)}>
                      <Plus className="h-4 w-4" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          </fieldset>}

          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <Switch id="enter-with-mic" checked={mic} onCheckedChange={setMic} />
              <Label htmlFor="enter-with-mic" className="font-normal">Enter with my microphone on</Label>
            </div>
            <Button type="submit" size="lg" className="w-full" disabled={!ready}>Enter the game</Button>
            {failed && <p role="alert" className="text-sm text-destructive">The game could not be opened yet. Please try again.</p>}
            <p className="text-sm text-foreground/60">Everyone in a game plays and talks together in its room.</p>
          </div>
        </form>
      </main>
    </div>
  );
}

function TokenPreview({ style }: { style: StyleId }) {
  const empty = <div className="grid h-full place-items-center"><StyleBadge style={style} className="h-20 w-20" /></div>;
  return (
    <div className="hidden h-48 rounded-xl border border-border bg-card/50 sm:block" aria-hidden>
      {hasWebGLSupport() ? (
        <BrainCanvasBoundary fallback={empty}>
          <Canvas frameloop="demand" dpr={[1, 1.5]} camera={{ position: [0.95, 1.2, 2.3], fov: 38 }} onCreated={({ camera }) => camera.lookAt(0, 0.64, 0)}>
            <ambientLight intensity={1.3} />
            <directionalLight position={[2, 4, 5]} intensity={1.6} />
            <CharacterToken style={style} />
          </Canvas>
        </BrainCanvasBoundary>
      ) : empty}
    </div>
  );
}
