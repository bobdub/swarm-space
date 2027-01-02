/**
 * BrainBuilderBar — Sims-style dock for placing UQRC prefabs.
 *
 * UQRC display:
 *   • Swatch     = compound color blended from real element colors.
 *   • Tooltip    = mass, water-resistance, flammability, shell tags.
 *   • Magnetic   = toggle (default ON); meaning "minimize ‖[D_μ,D_ν]‖".
 *
 * Lab section: a virtual tab that mirrors `mintedPrefabsStore` for the
 * current project. The first tile is "+ Create New" and routes to the
 * Lab with the project pre-wired; the rest render as normal PrefabTiles.
 *
 * Discovered section: a virtual tab with the Species Wiki.
 * Market section: a virtual tab with land for sale.
 */
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, FlaskConical, Plus, LandPlot as LandPlotIcon, Footprints, SlidersHorizontal, Dna, Store } from 'lucide-react';
import { setBuilderTopView } from '@/lib/brain/builderCameraStore';
import { BuilderOptionsPanel } from '@/components/brain/builder/BuilderOptionsPanel';
import { BuilderMarketPanel } from '@/components/brain/builder/BuilderMarketPanel';
import { BuilderDiscoveredPanel } from '@/components/brain/builder/BuilderDiscoveredPanel';
import { Button } from '@/components/ui/button';
import {
  PREFAB_SECTIONS,
  listPrefabsBySection,
  type PrefabSectionId,
  type Prefab,
  getPrefab,
} from '@/lib/brain/prefabHouseCatalog';
import { classifySize, SIZE_TIER_META } from '@/lib/brain/assetSizing';
import type { UseBrainBuilder } from '@/lib/brain/useBrainBuilder';
import {
  subscribeMintedPrefabs,
  type MintedRecord,
} from '@/lib/remix/mintedPrefabsStore';
import { labUrlFor } from '@/lib/remix/labProjectBridge';
import {
  loadLandPlots,
  plotKind,
  subscribeLandPlots,
  type LandPlot,
} from '@/lib/world/landPlots';
import { LANDMARK_CATALOG, type LandmarkPrefab } from '@/lib/world/landmarkCatalog';
import { goesStraightToHand } from '@/lib/brain/toolCatalog';
import { PrefabIcon } from '@/components/world/PrefabIcon';
import { toast } from 'sonner';
import { craftTool } from '@/lib/world/craftedTools';
import { isUnicycle } from '@/lib/brain/unicycle';
import { fetchUnicycle } from '@/lib/world/unicycleParking';
import { setHeldTool } from '@/lib/world/heldToolStore';
import { getEarthPose } from '@/lib/brain/earth';
import { poseTimeFromCreatedAt } from '@/lib/world/placementController';
import type { PlacementRecord } from '@/lib/world/worldPlacementsStore';

/**
 * Equipping straight from the bar. Catalog tools (knife / axe / shovel)
 * used to behave like blocks: tapping the tile armed a placement ghost,
 * so a player who "picked up a tool" never saw anything in hand. A tool
 * tile now goes directly into the hand slot with a synthetic source
 * record, so dropping it still lands a real placement in the world.
 */
export function equipCatalogTool(prefabId: string, actorId: string): void {
  const prefab = getPrefab(prefabId);
  const missing = prefab ? craftTool(prefab, actorId) : null;
  if (missing) {
    toast.error(missing);
    return;
  }
  if (isUnicycle(prefabId)) void fetchUnicycle(actorId);
  const now = Date.now();
  const source: PlacementRecord = {
    placementId: `equip-${prefabId}-${now}`,
    anchorId: 'earth',
    prefabId,
    actorId,
    hitPoint: [0, 0, 0],
    placedAtPoseTime: poseTimeFromCreatedAt(now),
    localNormal: [0, 1, 0],
    yaw: 0,
    createdAt: now,
    _origin: 'local',
  };
  void getEarthPose();
  setHeldTool({ prefabId, source });
}

/** Virtual section id — not present in PREFAB_SECTIONS. */
const LAB_SECTION = 'lab' as const;
const LANDMARKS_SECTION = 'landmarks' as const;
const OPTIONS_SECTION = 'options' as const;
const DISCOVERED_SECTION = 'discovered' as const;
const MARKET_SECTION = 'market' as const;
type BarSectionId =
  | PrefabSectionId
  | typeof LAB_SECTION
  | typeof LANDMARKS_SECTION
  | typeof OPTIONS_SECTION
  | typeof DISCOVERED_SECTION
  | typeof MARKET_SECTION;

interface BrainBuilderBarProps {
  builder: UseBrainBuilder;
  /** Project the bar is operating within, if any. */
  projectId?: string | null;
  /** Called when the user confirms a closed plot survey. */
  onConfirmPlot?: () => void;
  /** SWARM balance (display only). null means "unknown". */
  swarmBalance?: number | null;
  /** Local peer id — used to gate the Landmarks tab on plot ownership. */
  selfId?: string;
  /** Hide the section tabs + tiles; the inventory panel owns item picking. */
  hideCatalog?: boolean;
}

export function BrainBuilderBar({
  builder,
  projectId = null,
  onConfirmPlot,
  swarmBalance = null,
  selfId,
  hideCatalog = false,
}: BrainBuilderBarProps) {
  const {
    magnetic,
    setMagnetic,
    freeBuild,
    setFreeBuild,
    plotting,
    togglePlotting,
    plotMode,
    setPlotMode,
    pendingPlot,
    setPendingPlot,
    surveyProgress,
    activeSection,
    setActiveSection,
    selectedPrefabId,
    selectPrefab,
    exitBuild,
  } = builder;
  const navigate = useNavigate();

  /** Local override — when 'lab'/'landmarks' is picked, override the
   *  section list. They live outside `PREFAB_SECTIONS` so they don't
   *  collide with the catalog tabs. */
  const [virtualTab, setVirtualTab] = useState<
    typeof LAB_SECTION | typeof LANDMARKS_SECTION | typeof OPTIONS_SECTION | typeof DISCOVERED_SECTION | typeof MARKET_SECTION | null
  >(null);
  const currentTab: BarSectionId = virtualTab ?? activeSection;

  const [mints, setMints] = useState<MintedRecord[]>([]);
  useEffect(() => subscribeMintedPrefabs(setMints), []);

  // Plot ownership gate for the Landmarks tab.
  const [plots, setPlots] = useState<LandPlot[]>(() => loadLandPlots());
  useEffect(() => subscribeLandPlots(setPlots), []);
  // Overhead build camera — resets to off when the bar unmounts (build exit).
  useEffect(() => () => setBuilderTopView(false), []);
  const ownsAnyPlot = useMemo(
    () => !!selfId && plots.some((p) => p.ownerId === selfId && plotKind(p) === 'private'),
    [plots, selfId],
  );

  // A project's Lab tab shows its mints; the Main Brain shows the shared
  // (untagged) catalog.
  const labItems = useMemo(
    () => mints.filter((r) => (projectId ? r.projectId === projectId : !r.projectId)),
    [mints, projectId],
  );

  const items = useMemo(() => listPrefabsBySection(activeSection), [activeSection]);

  const openLab = () => navigate(labUrlFor(projectId));

  /** Lab tab — rendered right after the Tools tab. */
  const labTab = (
    <button
      type="button"
      role="tab"
      aria-selected={virtualTab === LAB_SECTION}
      onClick={() => setVirtualTab(LAB_SECTION)}
      className={[
        'whitespace-nowrap rounded-full px-3 py-1 text-[11px] transition-colors inline-flex items-center gap-1',
        virtualTab === LAB_SECTION
          ? 'bg-primary text-primary-foreground'
          : 'bg-muted/40 text-muted-foreground hover:bg-muted/70',
      ].join(' ')}
      data-section-id={LAB_SECTION}
    >
      <FlaskConical className="h-3 w-3" /> Lab
    </button>
  );

  // While actively walking a survey (no pending plot yet), hide the
  // entire bar so the world is fully walkable.
  if (plotting && !pendingPlot) {
    const commons = plotMode === 'commons';
    const canPurchase = !!surveyProgress && surveyProgress.boxes > 0;
    const boxes = surveyProgress?.boxes ?? 0;
    const price = commons ? 0 : (surveyProgress?.priceSwarm ?? 0);
    const canAfford =
      canPurchase && (swarmBalance == null || swarmBalance >= price);
    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center pb-[max(env(safe-area-inset-bottom),16px)]">
        <div className="pointer-events-auto flex max-w-[min(96vw,460px)] flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-amber-400/60 bg-background/90 px-2.5 py-1.5 text-[11px] text-amber-200 shadow-lg">
          <Footprints className="h-3.5 w-3.5 shrink-0" />
          <span className="shrink-0 font-semibold tabular-nums">
            {boxes} {boxes === 1 ? 'box' : 'boxes'}
          </span>
          <span className="shrink-0 text-amber-300/70">·</span>
          <span className="shrink-0 font-semibold tabular-nums">
            {commons ? 'Public · free' : `${price} SWARM`}
          </span>
          <span className="shrink-0 text-amber-300/70">·</span>
          <span className="shrink-0 text-[10px] text-amber-100/70">
            walk back to close
          </span>
          <button
            type="button"
            onClick={() => surveyProgress && setPendingPlot(surveyProgress)}
            disabled={!canPurchase || !canAfford}
            data-testid="plot-purchase-now"
            className="shrink-0 rounded-full border border-amber-400/70 bg-amber-400/25 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-50 hover:bg-amber-400/40 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Purchase
          </button>
          <button
            type="button"
            onClick={togglePlotting}
            className="shrink-0 rounded-full border border-amber-400/50 px-2 py-0.5 text-[10px] uppercase tracking-wide hover:bg-amber-400/15"
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  if (pendingPlot) {
    const commons = plotMode === 'commons';
    const shortfall = swarmBalance != null ? Math.max(0, pendingPlot.priceSwarm - swarmBalance) : 0;
    const canAfford = commons || swarmBalance == null || swarmBalance >= pendingPlot.priceSwarm;
    return (
      <div
        role="form"
        aria-label="Confirm Plot"
        className="pointer-events-auto absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 border-t border-amber-400/60 bg-background/90 px-4 pb-[max(env(safe-area-inset-bottom),16px)] pt-3 shadow-[0_-8px_32px_-12px_rgba(251,191,36,0.45)]"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-amber-300">
            <LandPlotIcon className="h-4 w-4" />
            <span className="text-sm font-semibold">{commons ? 'Lay Communal Land' : 'Claim Land Plot'}</span>
          </div>
          <Button type="button" size="icon" variant="ghost" aria-label="Cancel plot" onClick={() => setPendingPlot(null)} className="h-7 w-7">
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-2 text-[11px]">
          <Stat label="Size" value={`${pendingPlot.widthM.toFixed(1)} × ${pendingPlot.depthM.toFixed(1)} m`} />
          <Stat label="Boxes" value={`${pendingPlot.boxes}`} />
          <Stat label="Cost" value={commons ? 'Free (public)' : `${pendingPlot.priceSwarm} SWARM`} />
        </div>
        <div className="flex items-center justify-between gap-2">
          <div className="text-[11px] text-muted-foreground">
            {swarmBalance != null ? (
              canAfford ? (
                <>Balance: <span className="text-foreground">{swarmBalance.toFixed(2)} SWARM</span></>
              ) : (
                <span className="text-red-400">Need {shortfall.toFixed(2)} more SWARM</span>
              )
            ) : (
              <span>Balance unavailable</span>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPendingPlot(null)}
              className="rounded-full border border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground hover:bg-muted/60"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onConfirmPlot?.()}
              disabled={!canAfford}
              className="rounded-full border border-amber-400/70 bg-amber-400/20 px-4 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-400/30 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {commons ? 'Lay Public Land' : 'Confirm Plot'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="form"
      aria-label="Brain Builder Bar"
      className={[
        'pointer-events-auto absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 border-t bg-background/85 px-3 pb-[max(env(safe-area-inset-bottom),16px)] pt-2 transition-colors',
        freeBuild ? 'border-amber-400/60 shadow-[0_0_24px_-8px_rgba(251,191,36,0.45)]' : 'border-border/40',
      ].join(' ')}
    >
      {/* Tabs row — sections + Options, with always-visible close */}
      <div className="flex items-center gap-1.5">
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto" role="tablist" aria-label="Builder sections">
          {!hideCatalog && PREFAB_SECTIONS.map((s) => (
            <Fragment key={s.id}>
              <SectionTab
                id={s.id}
                label={s.label}
                active={virtualTab === null && activeSection === s.id}
                onSelect={() => { setVirtualTab(null); setActiveSection(s.id); }}
              />
              {/* Lab sits right after Tools: your minted prefabs and the canvas. */}
              {s.id === 'tools' && labTab}
            </Fragment>
          ))}
          {!hideCatalog && ownsAnyPlot && (
            <button
              type="button"
              role="tab"
              aria-selected={virtualTab === LANDMARKS_SECTION}
              onClick={() => setVirtualTab(LANDMARKS_SECTION)}
              className={[
                'whitespace-nowrap rounded-full px-3 py-1 text-[11px] transition-colors inline-flex items-center gap-1',
                virtualTab === LANDMARKS_SECTION
                  ? 'bg-amber-400 text-background'
                  : 'bg-amber-400/15 text-amber-200 hover:bg-amber-400/30',
              ].join(' ')}
              data-section-id={LANDMARKS_SECTION}
              title="Landmarks unlocked by plot ownership"
            >
              <LandPlotIcon className="h-3 w-3" /> Landmarks
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={virtualTab === DISCOVERED_SECTION}
            data-testid="builder-tab-discovered"
            onClick={() => setVirtualTab(virtualTab === DISCOVERED_SECTION ? null : DISCOVERED_SECTION)}
            className={[
              'whitespace-nowrap rounded-full px-3 py-1 text-[11px] transition-colors inline-flex items-center gap-1',
              virtualTab === DISCOVERED_SECTION
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted/40 text-muted-foreground hover:bg-muted/70',
            ].join(' ')}
            data-section-id={DISCOVERED_SECTION}
            title="Discovered — the evolved species you have met"
          >
            <Dna className="h-3 w-3" /> Discovered
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={virtualTab === MARKET_SECTION}
            data-testid="builder-tab-market"
            onClick={() => setVirtualTab(virtualTab === MARKET_SECTION ? null : MARKET_SECTION)}
            className={[
              'whitespace-nowrap rounded-full px-3 py-1 text-[11px] transition-colors inline-flex items-center gap-1',
              virtualTab === MARKET_SECTION
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted/40 text-muted-foreground hover:bg-muted/70',
            ].join(' ')}
            data-section-id={MARKET_SECTION}
            title="Market — land for sale"
          >
            <Store className="h-3 w-3" /> Market
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={virtualTab === OPTIONS_SECTION}
            data-testid="builder-tab-options"
            onClick={() =>
              setVirtualTab(virtualTab === OPTIONS_SECTION ? null : OPTIONS_SECTION)
            }
            className={[
              'whitespace-nowrap rounded-full px-3 py-1 text-[11px] transition-colors inline-flex items-center gap-1',
              virtualTab === OPTIONS_SECTION
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted/40 text-muted-foreground hover:bg-muted/70',
            ].join(' ')}
            data-section-id={OPTIONS_SECTION}
            title="Options — magnets, free build, plots, views"
          >
            <SlidersHorizontal className="h-3 w-3" /> Options
          </button>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Exit Builder Mode"
          onClick={exitBuild}
          className="h-7 w-7 shrink-0"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      {currentTab === OPTIONS_SECTION ? (
        /* Options tab — every builder toggle lives here */
        <BuilderOptionsPanel builder={builder} selfId={selfId} projectId={projectId} className="pb-1" />
      ) : currentTab === DISCOVERED_SECTION ? (
        <BuilderDiscoveredPanel selfId={selfId} className="max-h-[40vh] overflow-y-auto pb-1" />
      ) : currentTab === MARKET_SECTION ? (
        <BuilderMarketPanel selfId={selfId} className="max-h-[40vh] overflow-y-auto pb-1" />
      ) : !hideCatalog ? (
      <>
      {/* Asset tiles */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {currentTab === LAB_SECTION ? (
          <>
            <CreateNewLabTile onClick={openLab} />
            {labItems.map((rec) => (
              <PrefabTile
                key={rec.id}
                prefab={rec.prefab}
                selected={selectedPrefabId === rec.prefab.id}
                onSelect={() => selectPrefab(selectedPrefabId === rec.prefab.id ? null : rec.prefab.id)}
              />
            ))}
            {labItems.length === 0 && (
              <div className="px-2 py-3 text-[11px] text-muted-foreground">
                No Lab creations{projectId ? ' for this project' : ''} yet.
              </div>
            )}
          </>
        ) : currentTab === LANDMARKS_SECTION ? (
          <>
            {LANDMARK_CATALOG.map((lm) => (
              <LandmarkTile key={lm.id} landmark={lm} />
            ))}
          </>
        ) : (
          <>
            {items.map((p) => (
              <PrefabTile
                key={p.id}
                prefab={p}
                selected={selectedPrefabId === p.id}
                onSelect={() => {
                  if (goesStraightToHand(p.id)) {
                    selectPrefab(null);
                    equipCatalogTool(p.id, selfId ?? "local");
                    return;
                  }
                  selectPrefab(selectedPrefabId === p.id ? null : p.id);
                }}
              />
            ))}
            {items.length === 0 && (
              <div className="px-2 py-3 text-[11px] text-muted-foreground">
                No prefabs in this section yet.
              </div>
            )}
          </>
        )}
      </div>
      </>
      ) : null}

    </div>

  );
}

function LandmarkTile({ landmark }: { landmark: LandmarkPrefab }) {
  const planned = landmark.status === 'planned';
  return (
    <button
      type="button"
      disabled={planned}
      title={`${landmark.label} — ${landmark.description}${planned ? ' · Coming soon' : ''}`}
      className={[
        'flex min-w-[72px] flex-col items-center gap-1 rounded-md border px-2 py-1.5 transition-all',
        planned
          ? 'cursor-not-allowed border-amber-400/30 bg-amber-400/5 text-amber-200/60'
          : 'border-amber-400/60 bg-amber-400/10 text-amber-100 hover:bg-amber-400/20',
      ].join(' ')}
    >
      <span className="flex h-7 w-7 items-center justify-center rounded-sm border border-amber-400/40 bg-amber-400/10 text-[11px]">
        ★
      </span>
      <span className="max-w-[80px] truncate text-[10px] font-medium">{landmark.label}</span>
      <span className="text-[9px] opacity-70">{landmark.tier}</span>
      <span className="rounded-full bg-amber-400/15 px-1.5 py-[1px] text-[8px] uppercase tracking-wider">
        {planned ? 'Soon' : landmark.status}
      </span>
    </button>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border/50 bg-background/60 px-2 py-1">
      <div className="text-[9px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="text-[12px] font-semibold text-foreground/90">{value}</div>
    </div>
  );
}

function CreateNewLabTile({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Open the Lab to mint a new asset"
      aria-label="Create new Lab asset"
      className="flex min-w-[72px] flex-col items-center justify-center gap-1 rounded-md border border-dashed border-primary/50 bg-primary/5 px-2 py-1.5 text-primary transition-all hover:border-primary hover:bg-primary/10"
    >
      <span className="flex h-7 w-7 items-center justify-center rounded-sm border border-primary/40">
        <Plus className="h-4 w-4" />
      </span>
      <span className="text-[10px] font-medium">Create</span>
      <span className="text-[9px] text-primary/70">in Lab</span>
    </button>
  );
}

function SectionTab({
  id,
  label,
  active,
  onSelect,
}: {
  id: PrefabSectionId;
  label: string;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onSelect}
      className={[
        'whitespace-nowrap rounded-full px-3 py-1 text-[11px] transition-colors',
        active
          ? 'bg-primary text-primary-foreground'
          : 'bg-muted/40 text-muted-foreground hover:bg-muted/70',
      ].join(' ')}
      data-section-id={id}
    >
      {label}
    </button>
  );
}

function PrefabTile({
  prefab,
  selected,
  onSelect,
}: {
  prefab: Prefab;
  selected: boolean;
  onSelect: () => void;
}) {
  const tier = classifySize({
    width: prefab.width, depth: prefab.depth, height: prefab.height,
    mass: prefab.mass,
    natureHint: prefab.sectionId === 'consumables' ? false : undefined,
    // A catalog tool is holdable by definition — a 0.95 m shovel is still
    // a tool, so the size heuristic must not demote it to a block.
    toolHint: goesStraightToHand(prefab.id),
  });
  const tierMeta = SIZE_TIER_META[tier];
  const tooltip = [
    `${prefab.label} — ${prefab.formula}`,
    `${tierMeta.label} · ${prefab.width.toFixed(2)}×${prefab.depth.toFixed(2)}×${prefab.height.toFixed(2)} m`,
    `mass ${prefab.mass.toFixed(0)} kg`,
    `H₂O resist ${(prefab.waterResistance * 100).toFixed(0)}%`,
    `flammable ${(prefab.flammability * 100).toFixed(0)}%`,
    `shells n=${prefab.shellTags.join(',')}`,
  ].join(' · ');

  return (
    <button
      type="button"
      onClick={onSelect}
      title={tooltip}
      aria-pressed={selected}
      className={[
        'flex min-w-[72px] flex-col items-center gap-1 rounded-md border px-2 py-1.5 transition-all',
        selected
          ? 'border-primary bg-primary/10'
          : 'border-border/50 bg-background/60 hover:border-border',
      ].join(' ')}
    >
      <PrefabIcon prefab={prefab} className="h-7 w-7" />
      <span className="max-w-[80px] truncate text-[10px] font-medium text-foreground/90">
        {prefab.label}
      </span>
      <span className="text-[9px] text-muted-foreground">{prefab.formula}</span>
      <span
        className="rounded-full bg-muted/40 px-1.5 py-[1px] text-[8px] uppercase tracking-wider text-muted-foreground"
        title={`${tierMeta.label} sized asset`}
      >
        {tierMeta.glyph} {tierMeta.label}
      </span>
    </button>
  );
}

export default BrainBuilderBar;