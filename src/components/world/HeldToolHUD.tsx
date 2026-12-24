/**
 * HeldToolHUD — bottom-right floating chip showing the tool currently
 * held in the player's hand. Exposes:
 *   • Use   — applies the tool's verb to the currently selected
 *             placement (selectedBlockId in builder state).
 *   • Fill  — shovels only: puts one Dirt from the bag back into the pit
 *             picked or in front of the player (see `fillPitWithDirt`).
 *   • Drop  — puts the tool down in front of the player and clears the
 *             hand slot. A village NPC without that kind of tool may
 *             walk over and collect it.
 *
 * Pure UI seam; physics + verb logic live in `toolActions.ts`.
 */
import { useCallback, useEffect, useState } from 'react';
import { Fish, Hand, X, Flag } from 'lucide-react';
import { toast } from 'sonner';
import { useIsMobile } from '@/hooks/use-mobile';
import { FightBar, castLabel, castText, fishingLine, sharkLine, useFishing } from '@/components/brain/sea/FishingHud';
import { getCrewRole } from '@/lib/brain/sea/crew';
import { castSpotFor, handFloat, handRodPress, heldRod, isFishingRod, putHandRodAway, sharkAhead, tickHandRod } from '@/lib/brain/sea/handRod';
import { returnPondRod, returnPondRodIfFar } from '@/lib/brain/nature/pondRods';
import { getEarthPose, worldPosToLocalNormal, type Vec3 } from '@/lib/brain/earth';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { isPondPlot } from '@/lib/world/pondLand';
import { isVillagePlot } from '@/lib/world/villageLand';
import { isBarePublicLand } from '@/lib/world/landPlots';
import { ROAD_BLOCK_PRICE_SWARM, canPave } from '@/lib/world/roads';
import { landWorldName, landWorldOfBlock } from '@/lib/world/landGrid';
import { toolIconFor } from '@/components/world/toolIcon';
import { Button } from '@/components/ui/button';
import {
  getHeldTool,
  setHeldTool,
  subscribeHeldTool,
  type HeldTool,
} from '@/lib/world/heldToolStore';
import { getPrefab } from '@/lib/brain/prefabHouseCatalog';
import {
  applyToolToTarget,
  canFillPits,
  dropHeldToolOnGround,
  fillPitWithDirt,
  heldDirt,
} from '@/lib/world/toolActions';
import { subscribeHarvested } from '@/lib/remix/harvestedInventory';
import { getToolTarget, setToolTarget, subscribeToolTarget } from '@/lib/world/toolTargetStore';
import type { ToolTarget } from '@/lib/world/toolTargets';
import {
  blockStatus,
  isBoundaryMarker,
  setMarkerHold,
  subscribeMarkerHold,
  type MarkerHoldState,
} from '@/lib/world/boundaryMarker';
import { glanceAtBlock } from '@/lib/world/realEstateAppraisal';
import { openListings } from '@/lib/world/realEstateMarket';
import { QuoteLines } from '@/components/world/LandQuoteLines';

interface HeldToolHUDProps {
  selectedPlacementId: string | null;
  selfId?: string;
}

export function HeldToolHUD({ selectedPlacementId, selfId }: HeldToolHUDProps) {
  const [held, setHeld] = useState<HeldTool | null>(() => getHeldTool());
  const [target, setTarget] = useState<ToolTarget | null>(() => getToolTarget());
  useEffect(() => subscribeHeldTool(setHeld), []);
  useEffect(() => subscribeToolTarget(setTarget), []);
  const [dirt, setDirt] = useState<number>(() => heldDirt());
  useEffect(() => subscribeHarvested(() => setDirt(heldDirt())), []);

  if (!held) return null;
  const prefab = getPrefab(held.prefabId);
  if (!prefab) return null;
  if (isBoundaryMarker(held.prefabId)) {
    return <BoundaryMarkerHUD selfId={selfId} label={prefab.label} color={prefab.color} />;
  }

  if (isFishingRod(held.prefabId) && selfId) {
    return <FishingRodHUD selfId={selfId} held={held} label={prefab.label} color={prefab.color} />;
  }

  const ToolIcon = toolIconFor(held.prefabId);

  const onUse = async () => {
    // Null target → swing in the air in front of the user. selfId lets
    // toolActions probe the UQRC field at the player's forward swing point.
    await applyToolToTarget(held.prefabId, target, selfId);
  };

  const onFill = async () => {
    await fillPitWithDirt(held.prefabId, target, selfId);
  };

  const onDrop = async () => {
    // Put it down at the player's feet; village NPCs may come for it.
    await dropHeldToolOnGround(held, selfId);
    setHeldTool(null);
    setToolTarget(null);
  };

  return (
    <div
      role="form"
      aria-label="Held tool"
      title={`${prefab.label} — ${target ? target.label : 'swing'}`}
      className="pointer-events-auto absolute right-2 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-1 rounded-full border border-primary/40 bg-background/80 p-1 shadow-md backdrop-blur"
    >
      <Button
        type="button"
        size="icon"
        variant="default"
        onClick={onUse}
        className="h-9 w-9 rounded-full"
        aria-label={`Use ${prefab.label}`}
        title={`Use ${prefab.label}`}
      >
        <ToolIcon className="h-4 w-4" aria-hidden="true" data-testid="held-tool-icon" />
      </Button>
      {canFillPits(held.prefabId) && (
        <Button
          type="button"
          size="icon"
          variant="secondary"
          onClick={onFill}
          className="relative h-8 w-8 rounded-full text-sm"
          aria-label={`Fill the pit with Dirt (${dirt} held)`}
          title={`Fill pit · 1 Dirt (${dirt} held)`}
          data-testid="held-tool-fill"
        >
          <span aria-hidden="true">🟫</span>
          <span
            className="absolute -bottom-1 -right-1 min-w-[16px] rounded-full bg-background px-1 text-[9px] leading-4 text-foreground shadow"
            aria-hidden="true"
          >
            {dirt}
          </span>
        </Button>
      )}
      <span
        className="flex h-5 w-5 items-center justify-center rounded-full border border-border/50"
        style={{ backgroundColor: prefab.color }}
        aria-hidden="true"
      >
        <Hand className="h-3 w-3 text-foreground/80" />
      </span>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        onClick={onDrop}
        className="h-6 w-6"
        aria-label={`Drop ${prefab.label}`}
        title="Drop tool"
      >
        <X className="h-3 w-3" />
      </Button>
    </div>
  );
}

/**
 * Fishing Rod chip: cast at the water you face, then hook and fight as at a
 * boat's rod holder. F does the same as the button. With a rod from the Lab it
 * also says how far off the nearest shark is.
 */
function FishingRodHUD({ selfId, held, label, color }: { selfId: string; held: HeldTool; label: string; color: string }) {
  const fishing = useFishing();
  const mobile = useIsMobile();
  const [ready, setReady] = useState<string | null>(null);
  const press = useCallback(() => {
    const refused = handRodPress(selfId);
    if (refused) toast.message('No cast', { id: 'fishing-rod', description: refused });
  }, [selfId]);
  useEffect(() => {
    const look = () => {
      tickHandRod(selfId);
      const pos = getBrainPhysics().getBody(selfId)?.pos;
      if (pos && returnPondRodIfFar(worldPosToLocalNormal([pos[0], pos[1], pos[2]], getEarthPose()) as Vec3)) {
        toast.message('The rod went back to the pond', { id: 'fishing-rod' });
        return;
      }
      const at = handFloat() ? null : castSpotFor(selfId);
      const near = at?.ok ? sharkAhead(selfId) : null;
      const rod = near && heldRod();
      setReady(at && at.ok === false ? at.reason : near && rod ? sharkLine(near, rod.sharkRange) : null);
    };
    look();
    const timer = window.setInterval(look, 200);
    return () => { window.clearInterval(timer); putHandRodAway(); };
    // Another rod in the hand is another line.
  }, [selfId, held.prefabId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyF' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (getCrewRole()) return; // the boat's rod has F while you crew her
      press();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [press]);
  const onDrop = async () => {
    putHandRodAway();
    if (returnPondRod()) return;
    await dropHeldToolOnGround(held, selfId);
    setHeldTool(null);
    setToolTarget(null);
  };
  const hot = fishing.phase === 'bite' || fishing.phase === 'fight';
  const crewed = !!getCrewRole();
  return (
    <>
      <div
        role="form"
        aria-label="Fishing rod"
        data-testid="fishing-rod-hud"
        className="pointer-events-auto absolute right-2 top-1/2 z-30 flex w-24 -translate-y-1/2 flex-col items-center gap-1 rounded-2xl border border-primary/40 bg-background/80 p-1.5 shadow-md backdrop-blur"
      >
        <Button
          type="button"
          variant={hot ? 'secondary' : 'default'}
          data-testid="rod-cast"
          disabled={crewed}
          onPointerDown={(e) => { e.preventDefault(); press(); }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); press(); } }}
          className="h-11 w-full touch-none select-none rounded-full px-1 text-xs"
          aria-label={castLabel(fishing)}
          title={mobile ? undefined : 'F'}
        >
          {castText(fishing)}
        </Button>
        <span className="text-center text-[10px] leading-tight text-foreground/90" aria-live="polite" data-testid="rod-status">
          {fishing.phase === 'idle' ? ready ?? 'Line ready' : fishingLine(fishing)}
        </span>
        <span className="flex h-5 w-5 items-center justify-center rounded-full border border-border/50" style={{ backgroundColor: color }} aria-hidden="true">
          <Fish className="h-3 w-3 text-foreground/80" />
        </span>
        <Button type="button" size="icon" variant="ghost" onClick={onDrop} className="h-6 w-6" aria-label={held.borrowed ? `Put the ${label} back` : `Drop ${label}`} title={held.borrowed ? 'Put it back' : 'Drop rod'}>
          <X className="h-3 w-3" />
        </Button>
      </div>
      {!crewed && <FightBar fishing={fishing} mobile={mobile} onStrike={press} />}
    </>
  );
}

const ROAD_TEXT = {
  free: 'Buy this land first (switch to Land)',
  own: `Hold to lay road · ${ROAD_BLOCK_PRICE_SWARM} SWARM. The land becomes public, no refund`,
  foreign: "Another player's block",
  commons: 'Public road',
  water: "A road can't cross water",
} as const;

const BARE_TEXT = {
  road: `Public land · hold to lay road · ${ROAD_BLOCK_PRICE_SWARM} SWARM`,
  land: 'Public land · not for sale',
} as const;

const STATUS_TEXT = {
  free: 'Hold to claim',
  own: 'Your block',
  foreign: "Another player's block",
  commons: 'Communal land',
  water: "Water can't be claimed",
} as const;

/**
 * Boundary marker chip: shows what the targeted block is and offers a
 * hold-to-claim button for the block in front of the player (touch and
 * gamepad players). Pointer players can also press and hold the block
 * itself in the world (BoundaryMarkerLayer).
 */
function BoundaryMarkerHUD({ selfId, label, color }: { selfId?: string; label: string; color: string }) {
  const [hold, setHold] = useState<MarkerHoldState | null>(null);
  useEffect(() => subscribeMarkerHold(setHold), []);
  useEffect(() => () => setMarkerHold({ hudPressed: false }), []);

  const block = hold?.target && selfId ? blockStatus(hold.target.cx, hold.target.cz, selfId) : null;
  const status = block?.status ?? null;
  const road = hold?.mode === 'road';
  const quote = !road && status === 'free' && hold?.target ? glanceAtBlock(hold.target.cx, hold.target.cz) : null;
  const listing = !road && status === 'foreign' && hold?.target
    ? openListings().find((l) => l.blocks.some((b) => b.cx === hold.target?.cx && b.cz === hold.target.cz)) : undefined;
  const text = hold?.busy
    ? road ? 'Laying…' : 'Claiming…'
    : status
      ? isPondPlot(block?.plot) ? 'Village pond · public land'
        : isVillagePlot(block?.plot) ? 'NPC village · not for sale'
          : isBarePublicLand(block?.plot) ? BARE_TEXT[road ? 'road' : 'land'] : (road ? ROAD_TEXT : STATUS_TEXT)[status]
      : 'Point at a block';
  const world = hold?.target ? landWorldOfBlock(hold.target.cx) : 'earth';
  const priced = quote && !hold?.busy ? `${text} · ${quote.price} SWARM` : listing ? `For sale · ${listing.priceSwarm} SWARM` : text;
  const pct = Math.round((hold?.progress ?? 0) * 100);
  const press = (down: boolean) => setMarkerHold({ hudPressed: down });

  const onDrop = () => {
    setMarkerHold({ hudPressed: false });
    setHeldTool(null);
    setToolTarget(null);
  };

  return (
    <div
      role="form"
      aria-label="Boundary marker"
      data-testid="boundary-marker-hud"
      className="pointer-events-auto absolute right-2 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-1 rounded-2xl border border-primary/40 bg-background/80 p-1.5 shadow-md backdrop-blur"
    >
      <button
        type="button"
        aria-label={road ? `Hold to lay road here with the ${label}` : `Hold to claim this block with the ${label}`}
        title={road ? 'Press and hold to lay public road on the highlighted block' : 'Press and hold to claim the highlighted block'}
        data-testid="boundary-marker-hold"
        disabled={hold?.busy || !block || (road ? !canPave(block) : status !== 'free')}
        onPointerDown={(e) => { e.preventDefault(); press(true); }}
        onPointerUp={() => press(false)}
        onPointerLeave={() => press(false)}
        onPointerCancel={() => press(false)}
        onContextMenu={(e) => e.preventDefault()}
        className="relative flex h-11 w-11 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-50"
        style={{
          touchAction: 'none',
          background: pct > 0
            ? `conic-gradient(#22c55e ${pct * 3.6}deg, hsl(var(--primary)) 0deg)`
            : undefined,
        }}
      >
        <Flag className="h-4 w-4" />
      </button>
      <span className="max-w-[92px] text-center text-[10px] leading-tight text-foreground/90" data-testid="boundary-marker-status">
        {world !== 'earth' && <span className="block font-semibold first-letter:uppercase">{landWorldName(world)}</span>}
        {priced}
      </span>
      {quote && <QuoteLines quote={quote} max={3} className="w-[104px] text-[9px]" />}
      <div className="flex overflow-hidden rounded-full border border-border/60 text-[10px]" role="group" aria-label="What the marker lays">
        {(['land', 'road'] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={(hold?.mode ?? 'land') === m}
            data-testid={`boundary-marker-mode-${m}`}
            onClick={() => setMarkerHold({ mode: m })}
            className={`px-2 py-1 ${(hold?.mode ?? 'land') === m ? 'bg-primary text-primary-foreground' : 'text-foreground/70'}`}
          >
            {m === 'land' ? 'Land' : 'Road'}
          </button>
        ))}
      </div>
      <span
        className="flex h-5 w-5 items-center justify-center rounded-full border border-border/50"
        style={{ backgroundColor: color }}
        aria-hidden="true"
      >
        <Hand className="h-3 w-3 text-foreground/80" />
      </span>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        onClick={onDrop}
        className="h-6 w-6"
        aria-label={`Put away ${label}`}
        title="Put away"
      >
        <X className="h-3 w-3" />
      </Button>
    </div>
  );
}

export default HeldToolHUD;