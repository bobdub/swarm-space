/**
 * activity — what a villager is doing, in words it can say itself.
 *
 * Read from the shared routine (`villagePlan`), so every device hears the same.
 */
import type { Npc, NpcDrive } from '../npcTypes';
import { DIG_SITE_PREFIX, STATION_SITE_PREFIX, villagePlan, type VillagePlan } from '../villageSchedule';
import { npcWalkSpeed } from '../npcTickScheduler';
import { PUB_SITE_ID } from '../villagePub';
import type { StationId } from '../villageCraftYard';
import { getBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';
import { emberFolkOf, folkActivity } from '@/lib/brain/emberIsle/emberLife';
import { listWorkSites } from '@/lib/world/baseResources';

export interface NpcActivity {
  /** Stable name of the work, the same on the way to it and at it. */
  key: string;
  /** Follows "I am just …": "cutting wood", "on my way to cut wood". */
  doing: string;
  /** Words that belong to the work: they lean the villager's answers towards it. */
  topics: readonly string[];
}

interface Work { at: string; to: string; topics: readonly string[] }

const work = (at: string, to: string, ...topics: string[]): Work => ({ at, to: `on my way ${to}`, topics });

const DRIVES: Record<NpcDrive, Work> = {
  drink: work('getting water', 'to get water', 'water', 'spring', 'drink', 'river', 'rain'),
  eat: work('having a meal', 'to a meal', 'food', 'eat', 'meal', 'bread', 'hungry', 'cook'),
  hunt: work('hunting', 'to hunt', 'hunt', 'animal', 'animals', 'wild', 'forest'),
  fish: work('fishing', 'to fish', 'fish', 'fishing', 'sea', 'water', 'ocean', 'pond'),
  gather: work('cutting wood', 'to cut wood', 'wood', 'tree', 'trees', 'forest', 'fire'),
  grow: work('tending my garden', 'to my garden', 'garden', 'grow', 'growing', 'plant', 'plants', 'seed', 'seeds', 'flower', 'flowers'),
  craft: work('working at my craft', 'to the workshop', 'make', 'making', 'craft', 'work', 'tool', 'tools'),
  build: work('building my home', 'to build my home', 'build', 'building', 'home', 'house', 'wall', 'roof'),
  socialise: work('spending time with the others', 'to join the others', 'friend', 'friends', 'together', 'people', 'talk', 'community'),
  explore: { at: 'out for a walk', to: 'out for a walk', topics: ['walk', 'island', 'path', 'explore', 'world', 'land'] },
  rest: work('resting', 'to bed', 'rest', 'sleep', 'dream', 'dreams', 'night', 'quiet'),
};

const STATIONS: Record<StationId, Work> = {
  sawpit: work('sawing planks', 'to saw planks', 'wood', 'tree', 'trees', 'planks', 'saw'),
  stonecutter: work('cutting stone', 'to cut stone', 'stone', 'stones', 'rock', 'mountain'),
  brickworks: work('making bricks', 'to make bricks', 'brick', 'bricks', 'clay', 'fire', 'wall'),
  thatcher: work('making thatch', 'to make thatch', 'thatch', 'roof', 'grass', 'straw'),
};
const DIG = work('digging clay', 'to dig clay', 'clay', 'earth', 'dig', 'soil', 'ground');
const ROCK = work('gathering rock', 'to gather rock', 'stone', 'stones', 'rock', 'mountain');
const GRASS = work('cutting grass for thatch', 'to cut grass for thatch', 'grass', 'field', 'green', 'wind');
const TOOL = work('fetching a tool somebody dropped', 'to fetch a tool somebody dropped', 'tool', 'tools', 'lost', 'found');
const SHARKS = work('fishing for sharks', 'to fish for sharks', 'shark', 'sharks', 'night', 'fish', 'sea', 'beach', 'dark');
const BAR = work('minding the bar', 'to mind the bar', 'bar', 'drink', 'beer', 'people', 'story', 'stories');
const EVENING = work('at the bar for the evening', 'to the bar', 'bar', 'drink', 'beer', 'game', 'games', 'music', 'friends');

function workOf(plan: Pick<VillagePlan, 'drive' | 'siteId' | 'pub' | 'sharks'>): [string, Work] {
  const { drive, siteId } = plan;
  if (plan.sharks !== null) return ['sharks', SHARKS];
  if (siteId === PUB_SITE_ID) return plan.pub?.role.kind === 'bartender' ? ['bar', BAR] : ['evening', EVENING];
  if (drive === 'craft' && siteId) {
    if (siteId.startsWith(STATION_SITE_PREFIX)) {
      const id = siteId.slice(STATION_SITE_PREFIX.length) as StationId;
      if (STATIONS[id]) return [id, STATIONS[id]];
    }
    if (siteId.startsWith(DIG_SITE_PREFIX)) return ['clay', DIG];
    return craftSite(siteId);
  }
  return [drive, DRIVES[drive]];
}

/** A crafter out for its raw stock: a boulder or a grass tuft, told apart by the site. */
function craftSite(siteId: string): [string, Work] {
  const kind = listWorkSites().find((s) => s.id === siteId)?.kind;
  return kind === 'stone' ? ['rock', ROCK] : kind === 'fiber' ? ['grass', GRASS] : ['craft', DRIVES.craft];
}

/** What `npc` is doing at shared epoch `seconds`. */
export function npcActivity(npc: Npc, seconds: number): NpcActivity {
  // The people of Ember's Brew have days of their own (`emberIsle/emberLife.ts`).
  const islander = emberFolkOf(npc.id, seconds);
  if (islander) return folkActivity(islander, seconds);
  const plan = villagePlan(npc, seconds, npcWalkSpeed(npc));
  // The one thing outside the routine: off to pick up a dropped tool.
  const detour = npc.currentDrive === 'gather' && plan.drive !== 'gather' && !npc.atPub && (!!npc.face || Math.hypot(plan.tx - npc.tx, plan.tz - npc.tz) > 1);
  const [key, { at, to, topics }] = detour ? (['tool', TOOL] as [string, Work]) : workOf(plan);
  // Where the places are real, it is at work only once it stands there itself, not when the routine says so.
  const there = getBuilderRenderMode() === 'light' || (!npc.face && Math.hypot(plan.tx - npc.tx, plan.tz - npc.tz) <= 1);
  return { key, doing: plan.arrived && there && !detour ? at : to, topics };
}
