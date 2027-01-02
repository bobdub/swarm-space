/**
 * HeldToolHUD — the buttons of the tool in the player's hand, in the action
 * dock under the joystick. Exposes:
 *   • Use   — applies the tool's verb to the currently selected
 *             placement (selectedBlockId in builder state).
 *   • Fill  — shovels only: puts one Dirt from the bag back into the pit
 *             picked or in front of the player (see `fillPitWithDirt`).
 *   • Raise, Level — shovels off the Earth, in place of Fill: the ground of
 *             your own land itself (`terraformActions.ts`).
 *   • Drop  — puts the tool down in front of the player and clears the
 *             hand slot. A village NPC without that kind of tool may
 *             walk over and collect it.
 *
 * Pure UI seam; physics + verb logic live in `toolActions.ts`.
 */
import { useCallback, useEffect, useState } from 'react';
import { ArrowUpFromLine, Equal, X, Flag } from 'lucide-react';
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
import { GameAction } from '@/components/brain/hud/ActionDock';
import {
  getHeldTool,
  setHeldTool,
  subscribeHeldTool,
  type HeldTool,
} from '@/lib/world/heldToolStore';
import { isUnicycle } from '@/lib/brain/unicycle';
import { fetchUnicycle } from '@/lib/world/unicycleParking';
import { buildOwnerId } from '@/lib/world/buildOwnership';
import { getPrefab } from '@/lib/brain/prefabHouseCatalog';
import {
  applyToolToTarget,
  canFillPits,
  dropHeldToolOnGround,
  fillPitWithDirt,
  heldDirt,
} from '@/lib/world/toolActions';
import { groundAheadOffEarth, workGround } from '@/lib/world/terraformActions';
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

  const [offEarth, setOffEarth] = useState(false);
  useEffect(() => {
    if (!held) return;
    const look = () => setOffEarth(groundAheadOffEarth(selfId) !== null);
    look();
    const timer = window.setInterval(look, 500);
    return () => window.clearInterval(timer);
  }, [held, selfId]);

  if (!held) return null;
  const prefab = getPrefab(held.prefabId);
  if (!prefab) return null;
  if (isBoundaryMarker(held.prefabId)) {
    return <BoundaryMarkerHUD selfId={selfId} label={prefab.label} />;
  }

  if (isFishingRod(held.prefabId) && selfId) {
    return <FishingRodHUD selfId={selfId} held={held} label={prefab.label} />;
  }

  if (isUnicycle(held.prefabId)) {
    return <PutDown label="Get off the unicycle" title="Get off" onDrop={() => { void getOff(held, selfId); }} />;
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
    <>
      <GameAction
        row="steady"
        order={5}
        testId="held-tool-use"
        label={`Use ${prefab.label}`}
        title={`${prefab.label} — ${target ? target.label : 'swing'}`}
        className="bg-primary text-primary-foreground"
        icon={<ToolIcon className="h-4 w-4" aria-hidden="true" data-testid="held-tool-icon" />}
        onPress={() => { void onUse(); }}
      />
      {canFillPits(held.prefabId) && offEarth && (
        <>
          <GameAction
            row="steady"
            order={4}
            testId="held-tool-raise"
            label={`Raise the ground in front with Dirt (${dirt} held)`}
            title={`Raise the ground · 1 Dirt for each half metre (${dirt} held)`}
            text={`Raise ${dirt}`}
            icon={<ArrowUpFromLine className="h-4 w-4" aria-hidden="true" />}
            onPress={() => { workGround('raise', held.prefabId, selfId); }}
          />
          <GameAction
            row="steady"
            order={3.5}
            testId="held-tool-level"
            label="Make the ground in front level with where you stand"
            title="Make the ground in front level with where you stand"
            text="Level"
            icon={<Equal className="h-4 w-4" aria-hidden="true" />}
            onPress={() => { workGround('level', held.prefabId, selfId); }}
          />
        </>
      )}
      {canFillPits(held.prefabId) && !offEarth && (
        <GameAction
          row="steady"
          order={4}
          testId="held-tool-fill"
          label={`Fill the pit with Dirt (${dirt} held)`}
          title={`Fill pit · 1 Dirt (${dirt} held)`}
          text={String(dirt)}
          icon={<span aria-hidden="true">🟫</span>}
          onPress={() => { void onFill(); }}
        />
      )}
      <PutDown label={`Drop ${prefab.label}`} title={`Drop ${prefab.label}`} onDrop={() => { void onDrop(); }} />
    </>
  );
}

/** Leaves the unicycle standing at the rider's side, in place of any left before. */
async function getOff(held: HeldTool, selfId?: string): Promise<void> {
  setHeldTool(null);
  const parked = await dropHeldToolOnGround(held, selfId, 1);
  await fetchUnicycle(buildOwnerId(parked), parked.placementId);
}

/** Lets go of what is in the hand, on release: a slip of the thumb must not drop it. */
function PutDown({ label, title, onDrop }: { label: string; title: string; onDrop: () => void }) {
  return <GameAction row="steady" order={3} testId="held-tool-drop" label={label} title={title} onRelease={onDrop} icon={<X className="h-4 w-4" />} />;
}

/**
 * Fishing Rod chip: cast at the water you face, then hook and fight as at a
 * boat's rod holder. F does the same as the button. With a rod from the Lab it
 * also says how far off the nearest shark is.
 */
function FishingRodHUD({ selfId, held, label }: { selfId: string; held: HeldTool; label: string }) {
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
      <GameAction
        row="steady"
        order={5}
        testId="rod-cast"
        label={castLabel(fishing)}
        title="F"
        text={castText(fishing)}
        on={hot}
        disabled={crewed}
        onPress={press}
      />
      <PutDown label={held.borrowed ? `Put the ${label} back` : `Drop ${label}`} title={held.borrowed ? 'Put it back' : 'Drop rod'} onDrop={() => { void onDrop(); }} />
      <div
        data-testid="fishing-rod-hud"
        className="pointer-events-none absolute right-2 top-1/2 z-30 w-24 -translate-y-1/2 rounded-2xl border border-primary/40 bg-background/80 p-1.5 text-center text-[10px] leading-tight text-foreground/90 shadow-md"
      >
        <span aria-live="polite" data-testid="rod-status">
          {fishing.phase === 'idle' ? ready ?? 'Line ready' : fishingLine(fishing)}
        </span>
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
function BoundaryMarkerHUD({ selfId, label }: { selfId?: string; label: string }) {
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
      <GameAction
        row="steady"
        order={5}
        testId="boundary-marker-hold"
        label={road ? `Hold to lay road here with the ${label}` : `Hold to claim this block with the ${label}`}
        title={road ? 'Press and hold to lay public road on the highlighted block' : 'Press and hold to claim the highlighted block'}
        text={road ? 'Lay road' : 'Claim'}
        icon={<Flag className="h-4 w-4 shrink-0" />}
        disabled={hold?.busy || !block || (road ? !canPave(block) : status !== 'free')}
        hold={{
          onPointerDown: (e) => {
            e.preventDefault();
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
            press(true);
          },
          onPointerUp: () => press(false),
          onPointerCancel: () => press(false),
          onLostPointerCapture: () => press(false),
        }}
        progress={hold?.progress ?? 0}
      />
      <PutDown label={`Put away ${label}`} title="Put away" onDrop={onDrop} />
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
    </div>
  );
}

export default HeldToolHUD;