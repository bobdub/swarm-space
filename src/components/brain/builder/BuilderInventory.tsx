/**
 * BuilderInventory — the transparent middle-of-screen build panel.
 *
 * Replaces the bottom prefab dock as the place you choose what to make.
 * The world stays visible (and audible) behind it: the backdrop is a soft
 * wash, not an opaque sheet, and mic / camera / chat are untouched.
 *
 * Everything here is a lens over existing state:
 *   • totals come from `materials.ts`, which folds the element bag into
 *     Wood / Stone / Water / Fibre / Food — nothing is re-persisted;
 *   • costs are derived from each prefab's `constituents`, never typed;
 *   • picking an item only sets `builder.selectPrefab`, which arms the
 *     ghost. The lattice is still written solely by the block engine.
 *
 * Project rules: `role="form"` (no native <form>), every button
 * `type="button"`.
 */
import { useEffect, useMemo, useState } from 'react';
import * as ScrollArea from '@radix-ui/react-scroll-area';
import { X, Hammer, Infinity as InfinityIcon, Plus } from 'lucide-react';
import { toast } from 'sonner';
import {
  getPrefab,
  listPrefabsBySection,
  type Prefab,
  type PrefabSectionId,
} from '@/lib/brain/prefabHouseCatalog';
import {
  MATERIALS,
  GATHERED_GOODS,
  gatheredGoodTotals,
  materialTotals,
  subscribeMaterials,
  formatCost,
  checkAffordable,
  describeMissing,
  type MaterialId,
} from '@/lib/world/materials';
import { getToolAny, goesStraightToHand } from '@/lib/brain/toolCatalog';
import { subscribeHarvested } from '@/lib/remix/harvestedInventory';
import { isOnlinePlay, subscribePlayMode } from '@/lib/world/playMode';
import { COOKABLE_FOODS, cookedTotals } from '@/lib/world/cooking';
import { EatButton } from '@/components/brain/life/EatButton';
import { BuilderDiscoveredPanel } from '@/components/brain/builder/BuilderDiscoveredPanel';
import { BuilderDropsPanel } from '@/components/brain/builder/BuilderDropsPanel';
import { BuilderMarketPanel } from '@/components/brain/builder/BuilderMarketPanel';
import { BuilderOptionsPanel } from '@/components/brain/builder/BuilderOptionsPanel';
import { ToolPurchaseCard } from '@/components/brain/builder/ToolPurchaseCard';
import { costToTake } from '@/lib/world/craftedTools';
import { ownsTool, TOOL_PURCHASE_EVENT } from '@/lib/world/toolPurchases';
import { subscribeMintedPrefabs, type MintedRecord } from '@/lib/remix/mintedPrefabsStore';
import { subscribeForgedTools, type ForgedToolRecord } from '@/lib/brain/toolMintStore';
import { PrefabIcon } from '@/components/world/PrefabIcon';
import { LabPictureThumb } from '@/components/world/LabPictureView';
import { pictureOfPrefab } from '@/lib/world/labPicture';
import { readRodMix, rodRatings, rodScore } from '@/lib/brain/sea/rodCraft';
import { ownsAnyWall, setPictureInHand } from '@/lib/world/pictureHanging';
import { InfinityStudio } from '@/components/remix/InfinityStudio';
import { LabTab } from '@/components/remix/LabTab';
import { ProjectAppStore } from '@/components/brain/builder/ProjectAppStore';
import type { UseBrainBuilder } from '@/lib/brain/useBrainBuilder';

export interface InventorySection {
  id: string;
  label: string;
  /** Catalog sections folded into this panel section. */
  sources: PrefabSectionId[];
}

/** Plain-words grouping of the catalog. */
export const INVENTORY_SECTIONS: InventorySection[] = [
  { id: 'gathered', label: 'Gathered', sources: [] },
  { id: 'structures', label: 'Structures', sources: ['foundations', 'floors', 'walls'] },
  { id: 'buildings', label: 'Buildings', sources: ['buildings'] },
  { id: 'openings', label: 'Doors & Windows', sources: ['doors', 'windows'] },
  { id: 'roofs', label: 'Roofs', sources: ['roofs'] },
  { id: 'tools', label: 'Tools', sources: ['tools', 'consumables'] },
  // Right below Tools: your minted prefabs, forged tools and the canvas.
  { id: 'lab', label: 'Lab', sources: [] },
  // Outside sites and creations a project promotes; project Brains only.
  { id: 'apps', label: 'App Store', sources: [] },
  // The evolved species you have met, and their names.
  { id: 'discovered', label: 'Discovered', sources: [] },
  // Land for sale, and what land is worth.
  { id: 'market', label: 'Market', sources: [] },
  // Tokens from your wallet, left in the world for whoever finds them.
  { id: 'drops', label: 'Drops', sources: [] },
  { id: 'options', label: 'Options', sources: [] },
];

interface BuilderInventoryProps {
  open: boolean;
  builder: UseBrainBuilder;
  onClose: () => void;
  /**
   * The panel's X button. Leaves Builder Mode entirely (grid, ghost and
   * plot state go with it), matching the hammer toggle. Falls back to
   * `onClose` when not provided. Picking an item still uses `onClose`,
   * so the player stays in build mode to place it.
   */
  onExit?: () => void;
  /** Local peer id — used by the Options tab (dev roles, land). */
  selfId?: string;
  /** Equip a catalog tool straight into the hand slot. */
  onEquipTool?: (prefabId: string) => void;
  /** Project this Brain belongs to; absent in the Main Brain. */
  projectId?: string | null;
  projectName?: string;
}

export function BuilderInventory({
  open, builder, onClose, onExit, selfId, onEquipTool, projectId = null, projectName,
}: BuilderInventoryProps) {
  const [mints, setMints] = useState<MintedRecord[]>([]);
  const [forged, setForged] = useState<ForgedToolRecord[]>([]);
  useEffect(() => subscribeMintedPrefabs(setMints), []);
  useEffect(() => subscribeForgedTools(setForged), []);
  const [sectionId, setSectionId] = useState<string>('structures');
  /** The Lab canvas or Infinity's studio, opened in place inside the Lab section. */
  const [labOpen, setLabOpen] = useState<'canvas' | 'infinity' | null>(null);
  useEffect(() => { if (!open || sectionId !== 'lab') setLabOpen(null); }, [open, sectionId]);
  /** The App Store embed on screen, opened in place like the Lab canvas. */
  const [openAppId, setOpenAppId] = useState<string | null>(null);
  useEffect(() => { if (!open || sectionId !== 'apps') setOpenAppId(null); }, [open, sectionId]);
  const wide = labOpen !== null || openAppId !== null;
  const [totals, setTotals] = useState<Record<MaterialId, number>>(() => materialTotals());

  useEffect(() => subscribeMaterials(setTotals), []);
  // Honey, eggs, chickens, fish, sharks and gems: gathered goods that are not building materials.
  const [goods, setGoods] = useState(() => gatheredGoodTotals());
  useEffect(() => subscribeHarvested(() => setGoods(gatheredGoodTotals())), []);
  // Meals cooked on a fire pit's grill (never sold at the Trading Stand).
  const [cooked, setCooked] = useState(() => cookedTotals());
  useEffect(() => subscribeHarvested(() => setCooked(cookedTotals())), []);
  // Offline play: how much of each count was gathered offline, so the panel
  // can mark offline goods (they never show online, see `playMode.ts`).
  const [online, setOnline] = useState(() => isOnlinePlay());
  useEffect(() => subscribePlayMode(() => setOnline(isOnlinePlay())), []);
  const readOffline = () => ({
    materials: materialTotals({ offlineOnly: true }),
    goods: gatheredGoodTotals({ offlineOnly: true }),
    cooked: cookedTotals({ offlineOnly: true }),
  });
  const [offlineHeld, setOfflineHeld] = useState(readOffline);
  useEffect(() => subscribeHarvested(() => setOfflineHeld(readOffline())), []);
  // Totals also follow the play mode: going online hides the offline bag.
  useEffect(() => subscribePlayMode(() => {
    setTotals(materialTotals());
    setGoods(gatheredGoodTotals());
    setCooked(cookedTotals());
    setOfflineHeld(readOffline());
  }), []);
  const offlineMode = !online;
  const hasOfflineGoods = Object.values(offlineHeld.materials).some((n) => n > 0)
    || Object.values(offlineHeld.goods).some((n) => n > 0)
    || Object.values(offlineHeld.cooked).some((n) => n > 0);
  // Market tools (a `priceSwarm` prefab) this player has bought.
  const [owned, setOwned] = useState<Record<string, boolean>>({});
  const [buying, setBuying] = useState<Prefab | null>(null);

  // Escape closes the panel.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        // Lab canvas or embedded app open: Esc goes back to its list, and
        // only that. (Fullscreen catches its own Esc before this runs.)
        if (wide) {
          // Fullscreen: leave this Esc to the canvas or app, which only
          // exits fullscreen (and stops it), whichever listener runs first.
          if (document.querySelector('[data-testid="lab-canvas-fullscreen"], [data-panel-fullscreen]')) return;
          e.stopImmediatePropagation();
          setLabOpen(null);
          setOpenAppId(null);
          return;
        }
        onClose();
      }
    };
    // Capture phase, so the Lab's "back" wins over the scene's close-on-Esc.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose, wide]);

  const section = useMemo(
    () => INVENTORY_SECTIONS.find((s) => s.id === sectionId) ?? INVENTORY_SECTIONS[1],
    [sectionId],
  );

  const items = useMemo<Prefab[]>(() => {
    const out: Prefab[] = [];
    for (const src of section.sources) out.push(...listPrefabsBySection(src));
    return out;
  }, [section]);

  // Lab: assets minted into this Brain (the Main Brain's shared catalog is
  // the untagged ones), then every tool you forged; tools travel with you.
  const labItems = useMemo<Prefab[]>(() => {
    const out: Prefab[] = [];
    const seen = new Set<string>();
    for (const r of mints) {
      if (projectId ? r.projectId !== projectId : !!r.projectId) continue;
      if (seen.has(r.prefab.id)) continue;
      seen.add(r.prefab.id);
      out.push(r.prefab);
    }
    for (const t of forged) {
      const p = getPrefab(t.id);
      if (p && !seen.has(p.id)) { seen.add(p.id); out.push(p); }
    }
    return out;
  }, [mints, forged, projectId]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    const refresh = () => {
      const sold = items.filter((p) => p.priceSwarm);
      void Promise.all(sold.map(async (p) => [p.id, await ownsTool(selfId, p.id).catch(() => false)] as const))
        .then((rows) => { if (live) setOwned(Object.fromEntries(rows)); });
    };
    refresh();
    window.addEventListener(TOOL_PURCHASE_EVENT, refresh);
    return () => { live = false; window.removeEventListener(TOOL_PURCHASE_EVENT, refresh); };
  }, [open, items, selfId]);

  if (!open) return null;

  const pick = (prefab: Prefab) => {
    if (prefab.priceSwarm && !owned[prefab.id]) {
      setBuying(prefab);
      return;
    }
    if (goesStraightToHand(prefab.id)) {
      onEquipTool?.(prefab.id);
      onClose();
      return;
    }
    // A picture goes on a wall, not on the ground: carry it to one.
    const picture = pictureOfPrefab(prefab);
    if (picture) {
      if (!ownsAnyWall()) {
        toast.message('No wall to hang it on yet', { description: 'Build a wall, a house or a bar here first, then pick the picture again.' });
        return;
      }
      builder.selectPrefab(null);
      setPictureInHand({ name: prefab.label, picture });
      (onExit ?? onClose)();
      return;
    }
    builder.selectPrefab(prefab.id);
    onClose();
  };

  return (
    <div
      className={`pointer-events-none absolute inset-0 ${wide ? 'z-[120]' : 'z-[35]'} flex items-center justify-center p-3 animate-in fade-in duration-200`}
      data-testid="builder-inventory"
    >
      <div
        role="form"
        aria-label="Build inventory"
        className={[
          'pointer-events-auto flex flex-col overflow-hidden rounded-2xl border border-primary/30 shadow-[0_24px_80px_-24px_rgba(0,0,0,0.8)]',
          // The Lab canvas and embedded apps need more room; no backdrop blur
          // there, so their fullscreen mode can cover the whole viewport.
          wide
            ? 'max-h-[92vh] w-[min(98vw,1100px)] bg-background/95'
            : 'max-h-[76vh] w-[min(96vw,860px)] bg-background/55 backdrop-blur-md',
        ].join(' ')}
      >
        {/* Totals strip */}
        <div className="flex items-center gap-2 border-b border-border/40 px-3 py-2">
          <Hammer className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            {MATERIALS.map((m) => (
              <span
                key={m.id}
                data-testid={`material-total-${m.id}`}
                className="inline-flex items-center gap-1 rounded-full border border-border/50 bg-muted/40 px-2 py-0.5 text-[11px]"
                title={offlineMode && offlineHeld.materials[m.id] > 0
                  ? `${m.label}: ${totals[m.id]} (${offlineHeld.materials[m.id]} gathered offline)`
                  : `${m.label}: ${totals[m.id]}`}
              >
                <span aria-hidden="true">{m.icon}</span>
                <span className="text-muted-foreground">{m.label}</span>
                <span className="font-semibold tabular-nums text-foreground">{totals[m.id]}</span>
                {offlineMode && offlineHeld.materials[m.id] > 0 && (
                  <OfflineMark count={offlineHeld.materials[m.id]} testId={`material-offline-${m.id}`} compact />
                )}
              </span>
            ))}
          </div>
          <button
            type="button"
            aria-label="Exit Builder Mode"
            title="Exit Builder Mode"
            onClick={onExit ?? onClose}
            className="shrink-0 rounded-full p-1.5 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {offlineMode ? (
          <div
            role="note"
            data-testid="builder-offline-notice"
            className="border-b border-amber-400/30 bg-amber-400/10 px-3 py-1.5 text-[11px] leading-snug text-amber-200"
          >
            <span className="font-semibold">You're offline.</span>{' '}
            Counts marked <span className="font-semibold">offline</span> are offline goods: gathered while offline,
            usable only in offline play, never traded or synced. They won't show in your online counts, so those
            will be lower when you reconnect.
          </div>
        ) : hasOfflineGoods ? (
          <div
            role="note"
            data-testid="builder-offline-held-note"
            className="border-b border-border/40 px-3 py-1 text-[10px] text-muted-foreground"
          >
            You also hold offline goods. They're shown and usable only in offline play.
          </div>
        ) : null}

        <div className="flex min-h-0 flex-1">
          {/* Sections */}
          <ScrollArea.Root type="always" className="relative w-[132px] shrink-0 overflow-hidden border-r border-border/40">
            <ScrollArea.Viewport data-testid="inventory-rail" className="h-full w-full overscroll-contain">
              <div role="tablist" aria-label="Inventory sections" aria-orientation="vertical" className="flex flex-col gap-1 p-2 pr-3.5">
                {INVENTORY_SECTIONS.filter((s) => s.id !== 'apps' || projectId).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    role="tab"
                    aria-selected={s.id === section.id}
                    data-testid={`inventory-section-${s.id}`}
                    onClick={() => setSectionId(s.id)}
                    className={[
                      'shrink-0 rounded-lg px-2.5 py-2 text-left text-[12px] transition-colors',
                      s.id === section.id
                        ? 'bg-primary/20 font-semibold text-primary'
                        : 'text-muted-foreground hover:bg-muted/50',
                    ].join(' ')}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </ScrollArea.Viewport>
            {/* Drawn by the page, so phones that hide their own scrollbars show it too. */}
            <ScrollArea.Scrollbar orientation="vertical" className="flex w-2.5 touch-none select-none bg-muted/40 p-0.5">
              <ScrollArea.Thumb className="relative flex-1 rounded-full bg-primary/70" />
            </ScrollArea.Scrollbar>
          </ScrollArea.Root>

          {/* Tiles */}
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {section.id === 'options' ? (
              <BuilderOptionsPanel builder={builder} selfId={selfId} projectId={projectId} projectName={projectName} />
            ) : section.id === 'discovered' ? (
              <BuilderDiscoveredPanel selfId={selfId} />
            ) : section.id === 'market' ? (
              <BuilderMarketPanel selfId={selfId} />
            ) : section.id === 'drops' ? (
              <BuilderDropsPanel selfId={selfId} projectId={projectId} />
            ) : section.id === 'apps' && projectId ? (
              <ProjectAppStore projectId={projectId} openAppId={openAppId} onOpenApp={setOpenAppId} />
            ) : section.id === 'lab' && labOpen === 'canvas' ? (
              <LabTab embedded projectId={projectId} onBack={() => setLabOpen(null)} />
            ) : section.id === 'lab' && labOpen === 'infinity' && !projectId ? (
              <InfinityStudio onBack={() => setLabOpen(null)} />
            ) : section.id === 'lab' ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2" data-testid="inventory-lab">
                <button
                  type="button"
                  onClick={() => setLabOpen('canvas')}
                  data-testid="inventory-lab-create"
                  title={`Open the Lab canvas to draw for ${projectId ? 'this project' : 'the Main Brain'}`}
                  className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-primary/50 bg-primary/5 px-2 py-2.5 text-primary hover:border-primary hover:bg-primary/10"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-md border border-primary/40">
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="text-[12px] font-medium">Create in Lab</span>
                  <span className="text-[10px] text-primary/70">Draw with gathered materials</span>
                </button>
                {/* What Infinity paints goes to the Main Brain, so a project has no door to it. */}
                {!projectId && (
                  <button
                    type="button"
                    onClick={() => setLabOpen('infinity')}
                    data-testid="inventory-lab-infinity"
                    title="Let Infinity learn from your pictures and paint its own"
                    className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-primary/50 bg-primary/5 px-2 py-2.5 text-primary hover:border-primary hover:bg-primary/10"
                  >
                    <span className="flex h-9 w-9 items-center justify-center rounded-md border border-primary/40">
                      <InfinityIcon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="text-[12px] font-medium">Infinity paints</span>
                    <span className="text-[10px] text-primary/70">It learns from your pictures</span>
                  </button>
                )}
                {labItems.map((p) => (
                  <InventoryTile
                    key={p.id}
                    prefab={p}
                    selfId={selfId}
                    totals={totals}
                    selected={builder.selectedPrefabId === p.id}
                    onPick={() => pick(p)}
                  />
                ))}
                {labItems.length === 0 && (
                  <div className="col-span-full px-2 py-4 text-center text-[12px] text-muted-foreground">
                    No Lab creations {projectId ? 'for this project' : 'in the Main Brain'} yet.
                  </div>
                )}
              </div>
            ) : section.id === 'gathered' ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2">
                {MATERIALS.map((m) => (
                  <div
                    key={m.id}
                    className="flex flex-col items-center gap-1 rounded-xl border border-border/50 bg-muted/25 px-2 py-3"
                  >
                    <span className="text-2xl" aria-hidden="true">{m.icon}</span>
                    <span className="text-[12px] font-medium">{m.label}</span>
                    <span className="text-[13px] font-semibold tabular-nums text-primary">
                      {totals[m.id]}
                    </span>
                    {m.id === 'food' && <EatButton foodId="food" label="fruit" held={totals.food} />}
                    {offlineMode && offlineHeld.materials[m.id] > 0 && (
                      <OfflineMark count={offlineHeld.materials[m.id]} testId={`gathered-offline-${m.id}`} />
                    )}
                  </div>
                ))}
                {GATHERED_GOODS.map((g) => (
                  <div
                    key={g.id}
                    data-testid={`gathered-good-${g.id}`}
                    className="flex flex-col items-center gap-1 rounded-xl border border-border/50 bg-muted/25 px-2 py-3"
                  >
                    <span className="text-2xl" aria-hidden="true">{g.icon}</span>
                    <span className="text-[12px] font-medium">{g.label}</span>
                    <span className="text-[13px] font-semibold tabular-nums text-primary">{goods[g.id]}</span>
                    <EatButton foodId={g.id} label={g.label.toLowerCase()} held={goods[g.id]} />
                    {offlineMode && offlineHeld.goods[g.id] > 0 && (
                      <OfflineMark count={offlineHeld.goods[g.id]} testId={`gathered-offline-${g.id}`} />
                    )}
                  </div>
                ))}
                {COOKABLE_FOODS.filter((f) => cooked[f.cooked] > 0).map((f) => (
                  <div
                    key={f.cooked}
                    data-testid={`cooked-food-${f.cooked}`}
                    title={`Cooked on a fire pit · rows ${f.rowMetres} m`}
                    className="flex flex-col items-center gap-1 rounded-xl border border-border/50 bg-muted/25 px-2 py-3"
                  >
                    <span className="text-2xl" aria-hidden="true">{f.cookedIcon}</span>
                    <span className="text-[12px] font-medium">{f.label}</span>
                    <span className="text-[13px] font-semibold tabular-nums text-primary">{cooked[f.cooked]}</span>
                    <EatButton foodId={f.cooked} label={`a ${f.label}`} held={cooked[f.cooked]} />
                    {offlineMode && offlineHeld.cooked[f.cooked] > 0 && (
                      <OfflineMark count={offlineHeld.cooked[f.cooked]} testId={`cooked-offline-${f.cooked}`} />
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2">
                {buying && (
                  <ToolPurchaseCard
                    prefab={buying}
                    userId={selfId}
                    onBought={() => { setOwned((o) => ({ ...o, [buying.id]: true })); setBuying(null); }}
                    onCancel={() => setBuying(null)}
                  />
                )}
                {items.map((p) => (
                  <InventoryTile
                    key={p.id}
                    prefab={p}
                    selfId={selfId}
                    totals={totals}
                    selected={builder.selectedPrefabId === p.id}
                    owned={owned[p.id]}
                    onPick={() => pick(p)}
                  />
                ))}
                {items.length === 0 && (
                  <div className="col-span-full px-2 py-6 text-center text-[12px] text-muted-foreground">
                    Nothing in this section yet.
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** "N offline": how much of a count was gathered in offline play. */
function OfflineMark({ count, testId, compact = false }: { count: number; testId: string; compact?: boolean }) {
  return (
    <span
      data-testid={testId}
      title={`${count} gathered offline: usable in offline play only, never traded or synced`}
      className={[
        'inline-flex items-center rounded-full border border-amber-400/40 bg-amber-400/15 font-medium text-amber-200',
        compact ? 'px-1 text-[9px]' : 'px-1.5 py-px text-[10px]',
      ].join(' ')}
    >
      {count} offline
    </span>
  );
}

function InventoryTile({
  prefab,
  selfId,
  totals,
  selected,
  owned,
  onPick,
}: {
  prefab: Prefab;
  selfId?: string;
  totals: Record<MaterialId, number>;
  selected: boolean;
  /** For a Market tool: whether this player has bought it. */
  owned?: boolean;
  onPick: () => void;
}) {
  // Read fresh: a tool made once costs nothing the next time.
  const cost = costToTake(prefab, selfId);
  const priceLine = prefab.priceSwarm
    ? (owned ? 'Owned' : `${prefab.priceSwarm} SWARM or Credits`)
    : formatCost(cost);
  const afford = checkAffordable(cost, totals);
  const missing = describeMissing(afford.missing);
  const picture = pictureOfPrefab(prefab);
  const rodMix = readRodMix(getToolAny(prefab.id)?.rod);
  const rod = rodMix && rodRatings(rodMix);

  return (
    <button
      type="button"
      disabled={!afford.ok}
      onClick={onPick}
      data-testid={`inventory-tile-${prefab.id}`}
      data-affordable={afford.ok ? 'true' : 'false'}
      title={afford.ok ? `${prefab.label} — ${priceLine}` : `${prefab.label} — ${missing}`}
      className={[
        'flex flex-col items-center gap-1.5 rounded-xl border px-2 py-2.5 text-center transition-all',
        afford.ok
          ? 'border-border/60 bg-muted/30 hover:border-primary/60 hover:bg-primary/10'
          : 'cursor-not-allowed border-border/30 bg-muted/10 opacity-40',
        selected ? 'ring-2 ring-primary' : '',
      ].join(' ')}
    >
      {picture ? (
        <LabPictureThumb picture={picture} className="h-9 w-auto max-w-full rounded-sm border border-white/15" />
      ) : <PrefabIcon prefab={prefab} className="h-9 w-9" />}
      <span className="w-full truncate text-[12px] font-medium">{prefab.label}</span>
      <span className="w-full text-[10px] leading-tight text-muted-foreground">
        {picture ? 'Hang on a wall' : rod ? `Fish ${rodScore(rod.fish)} · Shark ${rodScore(rod.shark)}` : priceLine}
      </span>
      {!afford.ok && (
        <span className="w-full text-[9px] leading-tight text-amber-400/90">{missing}</span>
      )}
    </button>
  );
}
