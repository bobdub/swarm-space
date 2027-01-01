/**
 * LabTab — the Elemental Lab creator surface.
 *
 * Draw with the things you gather. The brush picker shows Wood, Stone,
 * Fiber, Water, Honey, Gems and Gold with your live stock; each ~100 px
 * of stroke spends one unit from your bag. Where two materials cross they
 * mix (`wetPaint.ts`), at no extra cost. What you drew becomes a
 * Molecule (via `labMaterials.compositionToMolecule`) that can be:
 *
 *   • minted as a placeable asset into the chosen Brain (Main Brain or one
 *     of your projects), or
 *   • forged into a tool whose purpose (Cut, Pick, Dig, Gather) is stamped
 *     into its spec, so its swing runs the matching interaction in-world,
 *   • made into a fishing rod (Fish), which fishes by what it was drawn
 *     from (`sea/rodCraft.ts`), or
 *   • kept as a picture (Hang), strokes and all, to hang on a wall you own.
 *
 * The target defaults to the Brain the Lab was opened from: the project
 * when launched from a project, otherwise the Main Brain.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Sparkles, RotateCcw, ArrowLeft, Fish, Frame, Hammer, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { VectorCanvas } from './VectorCanvas';
import { LabErrorBoundary } from './LabErrorBoundary';
import { ProjectPicker } from './ProjectPicker';
import { resetLab, stirLab, subscribeLab, type LabFieldStats } from '@/lib/remix/labField';
import { mintMolecule } from '@/lib/remix/lab.bus';
import { forgeMoleculeAsTool } from '@/lib/brain/tool.bus';
import { FORGE_TOOL_ACTIONS, type ForgeToolAction } from '@/lib/brain/toolForge';
import {
  ROD_FULL_UNITS, ROD_MATERIALS, rodHandling, rodRatings, rodScore,
} from '@/lib/brain/sea/rodCraft';
import {
  isMainBrainTarget,
  resolveDefaultLabTarget,
  setActiveProjectId,
  submitMoleculeToProject,
} from '@/lib/remix/labProjectBridge';
import {
  LAB_MATERIALS,
  compositionToMolecule,
  compositionTotal,
  defaultCreationName,
  getLabMaterial,
  labMaterialStocks,
  refundLabMaterial,
  spendLabMaterial,
  subscribeLabMaterialStocks,
  unitsForStroke,
  type LabComposition,
  type LabMaterialId,
} from '@/lib/remix/labMaterials';
import { recipeFormula, recipeLabel } from '@/lib/remix/pigmentMixer';
import { mixesOn, type PaintStroke, type PaintedMix } from '@/lib/remix/wetPaint';
import { pictureFromStrokes } from '@/lib/world/labPicture';
import type { SizePreset } from '@/lib/remix/labMint';
import { SIZE_PRESETS } from '@/lib/remix/labMint';
import { learnFinishedDrawing, learnFinishedPicture } from '@/lib/brain/art/artStudio';
import { getCurrentUser } from '@/lib/auth';
import { useToast } from '@/hooks/use-toast';

function actorId(): string {
  try {
    const id = getCurrentUser()?.id;
    if (id) return id;
  } catch { /* fall through */ }
  return (typeof localStorage !== 'undefined' && localStorage.getItem('peerId')) || 'local';
}

export interface LabTabProps {
  /**
   * Shown inside the builder panel instead of on the /remix page: the
   * target comes from `projectId` (not the URL) and the back button
   * calls `onBack` to return to the Lab list.
   */
  embedded?: boolean;
  /** Brain the panel belongs to (embedded only); null is the Main Brain. */
  projectId?: string | null;
  onBack?: () => void;
}

export function LabTab({ embedded = false, projectId = null, onBack }: LabTabProps = {}) {
  const [searchParams] = useSearchParams();
  const { toast } = useToast();

  const [materialId, setMaterialId] = useState<LabMaterialId>('wood');
  const [stocks, setStocks] = useState<Record<LabMaterialId, number>>(() => labMaterialStocks());
  const [composition, setComposition] = useState<LabComposition>({});
  const [name, setName] = useState('');
  const [toolAction, setToolAction] = useState<ForgeToolAction>('chop');
  const [sizePreset, setSizePreset] = useState<SizePreset>('small');
  /** Purpose "Hang" and size "Picture" are one choice, shown in both places. */
  const isPicture = sizePreset === 'painting';
  /** Purpose "Fish" and size "Fishing rod" are one choice too. */
  const isRod = !isPicture && toolAction === 'fish';
  const chooseSize = (v: string) => {
    if (v === 'rod') { setSizePreset('small'); setToolAction('fish'); return; }
    setSizePreset(v as SizePreset);
    if (toolAction === 'fish') setToolAction('chop');
  };
  const [strokes, setStrokes] = useState<PaintStroke[]>([]);
  const mixes = useMemo(() => mixesOn(strokes), [strokes]);
  const [stats, setStats] = useState<LabFieldStats>({ ticks: 0, qScore: 0 });
  const [busy, setBusy] = useState<'mint' | 'forge' | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [clearSignal, setClearSignal] = useState(0);
  const [target, setTarget] = useState<string>(() =>
    embedded
      ? resolveDefaultLabTarget({ projectId })
      : resolveDefaultLabTarget({ projectId: searchParams.get('projectId'), target: searchParams.get('target') }),
  );

  // Leaving the Lab with an unminted drawing returns its materials.
  const compositionRef = useRef<LabComposition>({});
  compositionRef.current = composition;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      resetLab();
      for (const m of LAB_MATERIALS) refundLabMaterial(m.id, compositionRef.current[m.id] ?? 0);
    };
  }, []);

  /** A failed mint/forge gives its reserved drawing back (or its materials, if the Lab closed). */
  const releaseReserved = (reserved: LabComposition) => {
    if (mountedRef.current) setComposition(reserved);
    else for (const m of LAB_MATERIALS) refundLabMaterial(m.id, reserved[m.id] ?? 0);
  };

  useEffect(() => subscribeLab(setStats), []);
  useEffect(() => subscribeLabMaterialStocks(setStocks), []);

  // Follow the URL if the Lab is re-opened from another Brain mid-session.
  useEffect(() => {
    if (embedded) return;
    const next = resolveDefaultLabTarget({ projectId: searchParams.get('projectId'), target: searchParams.get('target') });
    setTarget(next);
    if (!isMainBrainTarget(next)) setActiveProjectId(next);
  }, [searchParams, embedded]);

  // Escape leaves the fullscreen canvas.
  useEffect(() => {
    if (!expanded) return;
    // Capture phase + stop: this Esc only leaves fullscreen, nothing else
    // (the builder panel would otherwise also go back or close).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setExpanded(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [expanded]);

  const material = getLabMaterial(materialId);
  const drawn = compositionTotal(composition);
  const onMainBrain = isMainBrainTarget(target);
  const targetLabel = onMainBrain ? 'Main Brain' : 'Project';
  const creationName = name.trim() || defaultCreationName(composition);

  const handleStrokeCommit = (lengthPx: number): boolean => {
    const units = unitsForStroke(lengthPx);
    if (units <= 0) return true;
    if (!spendLabMaterial(materialId, units)) {
      toast({
        title: `Not enough ${material.label}`,
        description: `That stroke needs ${units} ${material.label}. Gather more in the world.`,
        variant: 'destructive',
      });
      return false;
    }
    setComposition((c) => ({ ...c, [materialId]: (c[materialId] ?? 0) + units }));
    stirLab(materialId, units);
    return true;
  };

  /** Empty paper, and a calm field for the next drawing. */
  const clearCanvas = () => {
    setClearSignal((n) => n + 1);
    resetLab();
  };

  /** Clear the drawing. Unminted materials go back to the bag. */
  const clearDrawing = (refund: boolean) => {
    if (refund) {
      for (const m of LAB_MATERIALS) refundLabMaterial(m.id, composition[m.id] ?? 0);
    }
    setComposition({});
    clearCanvas();
  };

  const molecule = useMemo(() => compositionToMolecule(composition, creationName), [composition, creationName]);

  const handleMint = async () => {
    if (!molecule || busy) return;
    setBusy('mint');
    const drawing = pictureFromStrokes(strokes);
    const picture = isPicture ? drawing ?? undefined : undefined;
    // Reserve the drawing's materials now: leaving or clearing the Lab while
    // this awaits must not refund them on top of the finished asset.
    const reserved = composition;
    setComposition({});
    compositionRef.current = {};
    try {
      const who = actorId();
      if (onMainBrain) {
        // No project tag: the asset joins the shared Main Brain catalog.
        const rec = await mintMolecule({ molecule, actorId: who, sizePreset, picture });
        // Shared with everybody now; Infinity may look at it if the member lets it.
        if (picture) learnFinishedPicture(rec.id, who, picture, name);
        else if (drawing) learnFinishedDrawing(rec.id, who, drawing, name);
      } else {
        await submitMoleculeToProject({ projectId: target, molecule, actorId: who, sizePreset, picture });
      }
      toast({
        title: isPicture ? 'Picture made' : `Minted to ${onMainBrain ? 'the Main Brain' : 'your project'}`,
        description: isPicture
          ? `Pick ${molecule.name} in the Builder's Lab tab, then tap one of your walls to hang it.`
          : `${molecule.name} is ready in the Builder's Lab tab.`,
      });
      clearCanvas();
      setName('');
    } catch (err) {
      releaseReserved(reserved);
      console.error('[LabTab] mint failed', err);
      toast({ title: 'Mint failed', description: err instanceof Error ? err.message : 'Unknown error', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const handleForge = async () => {
    if (!molecule || busy) return;
    setBusy('forge');
    const drawing = pictureFromStrokes(strokes);
    const who = actorId();
    // Reserve the drawing's materials now: leaving or clearing the Lab while
    // this awaits must not refund them on top of the finished asset.
    const reserved = composition;
    setComposition({});
    compositionRef.current = {};
    try {
      const rec = await forgeMoleculeAsTool({
        molecule,
        actorId: who,
        actionKind: toolAction,
        rodMix: isRod ? reserved : undefined,
        projectId: onMainBrain ? undefined : target,
      });
      if (onMainBrain && drawing) learnFinishedDrawing(rec.id, who, drawing, name);
      toast({
        title: isRod ? 'Rod made' : 'Tool forged',
        description: isRod ? `${rec.tool.label} is in your Tools and Lab tabs. Take it to the water and cast.` : `${rec.tool.label} is in your Tools and Lab tabs. Equip it to ${FORGE_TOOL_ACTIONS.find((a) => a.id === toolAction)?.label.toLowerCase()}.`,
      });
      clearCanvas();
      setName('');
    } catch (err) {
      releaseReserved(reserved);
      console.error('[LabTab] forge failed', err);
      toast({ title: 'Forge failed', description: err instanceof Error ? err.message : 'Unknown error', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const canvas = (
    <LabErrorBoundary>
      <VectorCanvas
        material={materialId}
        onStrokeCommit={handleStrokeCommit}
        onStrokesChange={setStrokes}
        onClear={() => clearDrawing(true)}
        clearSignal={clearSignal}
        expanded={expanded}
        onToggleExpand={() => setExpanded((v) => !v)}
      />
    </LabErrorBoundary>
  );

  return (
    <div
      className={embedded
        ? 'grid grid-cols-1 gap-3 sm:grid-cols-[1fr_200px]'
        : 'grid grid-cols-1 gap-3 md:h-[calc(100vh-13rem)] md:grid-cols-[1fr_260px]'}
      data-testid={embedded ? 'lab-embedded' : undefined}
    >
      {/* Canvas + HUD */}
      <div className="flex min-h-0 flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            {/* On the /remix page the page's own Back button does this job. */}
            {onBack && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={onBack}
                className="h-7 gap-1 text-[11px]"
                aria-label="Back to your Lab creations"
                title="Back to your Lab creations"
                data-testid="lab-back"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </Button>
            )}
            <span className="rounded-full bg-primary/15 px-2.5 py-0.5 font-medium text-primary">Lab</span>
            <span className="hidden sm:inline">Draw with what you gather.</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
            <ProjectPicker value={target} onChange={(id) => setTarget(id ?? resolveDefaultLabTarget({}))} includeMainBrain label="Target" />
            <span>Q {stats.qScore.toFixed(4)}</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => clearDrawing(true)}
              className="h-7 gap-1 text-[11px]"
              title="Clear the drawing and return its materials"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </Button>
          </div>
        </div>

        {/* One wrapper either way, so going fullscreen keeps the drawing. */}
        <div
          className={expanded
            ? 'fixed inset-0 z-50 flex flex-col gap-2 bg-background p-3'
            : embedded
              ? 'flex h-[42vh] min-h-[220px] flex-col'
              : 'flex h-[55vh] min-h-[260px] flex-col md:h-auto md:flex-1'}
          role={expanded ? 'dialog' : undefined}
          aria-label={expanded ? 'Fullscreen Lab canvas' : undefined}
          data-testid={expanded ? 'lab-canvas-fullscreen' : 'lab-canvas'}
        >
          {expanded && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
              <span className="rounded-full bg-primary/15 px-2.5 py-0.5 font-medium text-primary">Lab · fullscreen</span>
              <MaterialChips selected={materialId} stocks={stocks} onSelect={setMaterialId} />
              <CompositionChips composition={composition} />
            </div>
          )}
          <div className="min-h-0 flex-1">{canvas}</div>
        </div>

        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border/30 bg-background/40 px-2 py-1.5">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Drawn</span>
          {drawn > 0 ? <CompositionChips composition={composition} /> : (
            <span className="text-[10px] text-muted-foreground">Pick a material and draw. Each stroke spends from your bag.</span>
          )}
          {drawn > 0 && <MixChips mixes={mixes} />}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={defaultCreationName(composition)}
            aria-label="Creation name"
            className="h-8 w-[12rem] text-[11px]"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Select value={isRod ? 'rod' : sizePreset} onValueChange={chooseSize}>
              <SelectTrigger className="h-8 w-[140px] text-[11px]" aria-label="Mint size">
                <SelectValue placeholder="Size" />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(SIZE_PRESETS) as SizePreset[]).map((k) => (
                  <SelectItem key={k} value={k} className="text-[11px]">
                    {SIZE_PRESETS[k].label}
                  </SelectItem>
                ))}
                <SelectItem value="rod" className="text-[11px]">Fishing rod</SelectItem>
              </SelectContent>
            </Select>
            <Button
              type="button"
              size="sm"
              disabled={!molecule || busy !== null}
              onClick={isRod ? handleForge : handleMint}
              className="h-8 gap-1 text-[11px]"
              title={!molecule ? 'Draw something first' : isRod ? `Make ${creationName} a fishing rod` : isPicture ? `Make ${creationName} a picture to hang` : `Mint ${creationName} into the ${targetLabel}`}
              data-testid="lab-mint"
            >
              {isRod ? <Fish className="h-3.5 w-3.5" /> : isPicture ? <Frame className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
              {isRod ? (busy === 'forge' ? 'Making…' : 'Make rod') : isPicture ? (busy === 'mint' ? 'Making…' : 'Make picture') : busy === 'mint' ? 'Minting…' : `Mint to ${targetLabel}`}
            </Button>
          </div>
        </div>

        {/* Purpose — stamped into the forged tool, or Hang for a picture */}
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border/30 bg-background/40 px-2 py-1.5" role="radiogroup" aria-label="Purpose">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Purpose</span>
          {FORGE_TOOL_ACTIONS.filter((a) => a.id !== 'fish').map((a) => (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={!isPicture && toolAction === a.id}
              data-testid={`lab-tool-action-${a.id}`}
              onClick={() => { setToolAction(a.id); if (isPicture) setSizePreset('small'); }}
              title={`${a.label} (${a.tool}): ${a.hint}`}
              className={[
                'rounded-full border px-2.5 py-0.5 text-[11px] transition-colors',
                purposePill(!isPicture && toolAction === a.id),
              ].join(' ')}
            >
              {a.label} <span className="opacity-60">· {a.tool}</span>
            </button>
          ))}
          <button
            type="button"
            role="radio"
            aria-checked={isPicture}
            data-testid="lab-purpose-hang"
            onClick={() => setSizePreset('painting')}
            title="Hang (Picture): your drawing in a frame, for any wall you own."
            className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${purposePill(isPicture)}`}
          >
            Hang <span className="opacity-60">· Picture</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={isRod}
            data-testid="lab-tool-action-fish"
            onClick={() => chooseSize('rod')}
            title="Fish (Rod and reel): casts for fish and sharks. Its materials decide how well."
            className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${purposePill(isRod)}`}
          >
            Fish <span className="opacity-60">· Rod and reel</span>
          </button>
          {!isPicture && !isRod && <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!molecule || busy !== null}
            onClick={handleForge}
            className="ml-auto h-8 gap-1 text-[11px]"
            data-testid="lab-forge-tool"
            title={molecule ? `Forge ${creationName} as a tool` : 'Draw something first'}
          >
            <Hammer className="h-3.5 w-3.5" />
            {busy === 'forge' ? 'Forging…' : 'Forge Tool'}
          </Button>}
        </div>
        {isRod && <RodPanel composition={composition} />}
      </div>

      {/* Material picker */}
      <aside className="rounded-md border border-border/40 bg-background/40 p-2" aria-label="Materials">
        <div className="mb-2 px-1 text-[10px] uppercase tracking-wider text-muted-foreground">Gathered materials</div>
        <div className={embedded ? 'grid grid-cols-2 gap-1.5 sm:grid-cols-1' : 'grid grid-cols-2 gap-1.5 md:grid-cols-1'}>
          {LAB_MATERIALS.map((m) => {
            const held = stocks[m.id] ?? 0;
            const selected = m.id === materialId;
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={selected}
                data-testid={`lab-material-${m.id}`}
                onClick={() => setMaterialId(m.id)}
                title={held > 0 ? `${m.label} · ${m.role} · you hold ${held}` : `${m.label} · gather some in the world first`}
                className={[
                  'relative flex items-center gap-2 rounded-md border px-2 py-1.5 text-left transition-all',
                  selected
                    ? 'border-primary bg-primary/10'
                    : held > 0
                      ? 'border-border/50 bg-background/60 hover:border-border'
                      : 'border-border/30 bg-background/30 opacity-60 hover:opacity-90',
                ].join(' ')}
              >
                <span className="h-5 w-5 shrink-0 rounded-full border border-white/15" style={{ backgroundColor: m.color }} aria-hidden="true" />
                <span className="flex min-w-0 flex-col leading-tight">
                  <span className="truncate text-[12px] font-medium text-foreground/90">{m.label}</span>
                  <span className="truncate text-[10px] text-muted-foreground" data-testid={`lab-material-role-${m.id}`}>
                    {isRod ? `Fish ${rodScore(ROD_MATERIALS[m.id].fish)} · Shark ${rodScore(ROD_MATERIALS[m.id].shark)}` : m.role}
                  </span>
                </span>
                <span className="ml-auto text-[11px] font-semibold tabular-nums text-primary">{held}</span>
                {held <= 0 && <Lock className="absolute right-1 top-1 h-2.5 w-2.5 text-muted-foreground" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </aside>
    </div>
  );
}

/** What the rod being drawn will do: two ratings, and what they mean on the water. */
function RodPanel({ composition }: { composition: LabComposition }) {
  const drawn = compositionTotal(composition);
  const ratings = rodRatings(composition);
  const h = rodHandling(composition);
  const bars = [
    { id: 'fish', label: 'Fish', value: ratings.fish, note: h.forSharks ? 'A shark rod: fish seldom bite' : `Bites in ${Math.round(h.biteWait * 100)}% of the usual wait` },
    { id: 'shark', label: 'Shark', value: ratings.shark, note: `Draws sharks from ${Math.round(h.sharkRange)} m · ${h.sharkMisses} ${h.sharkMisses === 1 ? 'miss' : 'misses'} lose it` },
  ];
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-border/30 bg-background/40 px-2 py-1.5" data-testid="lab-rod-panel">
      {bars.map((b) => (
        <div key={b.id} className="flex flex-wrap items-center gap-x-2 text-[11px]">
          <span className="w-10 font-medium">{b.label}</span>
          <span className="h-2 w-28 overflow-hidden rounded-full bg-muted/50" aria-hidden="true">
            <span className="block h-full rounded-full bg-primary" style={{ width: `${b.value * 100}%` }} />
          </span>
          <span className="w-10 tabular-nums" data-testid={`lab-rod-${b.id}`}>{rodScore(b.value)}/10</span>
          {drawn > 0 && <span className="text-muted-foreground">{b.note}</span>}
        </div>
      ))}
      <span className="text-[10px] text-muted-foreground">
        {drawn < ROD_FULL_UNITS
          ? `${drawn}/${ROD_FULL_UNITS} drawn. A bigger drawing makes a sturdier rod, up to ${ROD_FULL_UNITS}.`
          : 'Full strength. From here only the mix of materials counts.'}
      </span>
    </div>
  );
}

function purposePill(on: boolean): string {
  return on
    ? 'border-primary/60 bg-primary/15 text-primary'
    : 'border-border/50 bg-muted/30 text-muted-foreground hover:bg-muted/60';
}

function MaterialChips({
  selected,
  stocks,
  onSelect,
}: {
  selected: LabMaterialId;
  stocks: Record<LabMaterialId, number>;
  onSelect: (id: LabMaterialId) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {LAB_MATERIALS.map((m) => (
        <button
          key={m.id}
          type="button"
          aria-pressed={selected === m.id}
          onClick={() => onSelect(m.id)}
          className={[
            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px]',
            selected === m.id ? 'border-primary bg-primary/15 text-primary' : 'border-border/50 bg-muted/30',
          ].join(' ')}
        >
          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: m.color }} aria-hidden="true" />
          {m.label} {stocks[m.id] ?? 0}
        </button>
      ))}
    </div>
  );
}

/** The colours that came from two materials meeting, and what is in them. */
function MixChips({ mixes }: { mixes: PaintedMix[] }) {
  const shown = mixes.slice(0, 6);
  return (
    <div className="flex basis-full flex-wrap items-center gap-1" data-testid="lab-mixes">
      <span className="mr-1 text-[10px] uppercase tracking-wider text-muted-foreground">Mixed</span>
      {shown.length === 0 && (
        <span className="text-[10px] text-muted-foreground">Draw one material across another and they mix.</span>
      )}
      {shown.map((m) => (
        <span key={m.key} title={recipeFormula(m.recipe)} className="inline-flex items-center gap-1 rounded-full bg-muted/40 px-1.5 py-[1px] text-[10px] text-foreground/80">
          <span className="h-2.5 w-2.5 rounded-full border border-white/15" style={{ backgroundColor: m.color }} aria-hidden="true" />
          {recipeLabel(m.recipe)}
        </span>
      ))}
      {mixes.length > shown.length && <span className="text-[10px] text-muted-foreground">+{mixes.length - shown.length} more</span>}
    </div>
  );
}

function CompositionChips({ composition }: { composition: LabComposition }) {
  return (
    <div className="flex flex-wrap gap-1">
      {LAB_MATERIALS.filter((m) => (composition[m.id] ?? 0) > 0).map((m) => (
        <span key={m.id} className="inline-flex items-center gap-1 rounded-full bg-muted/40 px-1.5 py-[1px] text-[10px] text-foreground/80">
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: m.color }} aria-hidden="true" />
          {m.label} ×{composition[m.id]}
        </span>
      ))}
    </div>
  );
}

export default LabTab;
