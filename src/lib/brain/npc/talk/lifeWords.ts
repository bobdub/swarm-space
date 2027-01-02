/**
 * lifeWords — how a villager's evolving life stands, as facts for the talk
 * panel. Game only: on Light and Base a villager has no history to tell.
 */
import { getBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';
import type { Npc } from '../npcTypes';
import { emberFolkOf } from '@/lib/brain/emberIsle/emberLife';
import { BEDTIME_H, wakeHour } from '../villageNeeds';
import { lifeAt, villagerClock } from '../villageSchedule';

/** From here on it counts as the villager's calling. */
const CALLING = 0.5;
/** A body clock this many hours late makes a night owl. */
const OWL_H = 3;

function clock(hours: number): string {
  const minutes = ((Math.round(hours * 60) % 1440) + 1440) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Such as "Health 97% · night owl, sleeps about 03:10 to 12:00 · drawn to the bar", or null. */
export function lifeWords(npc: Npc, seconds: number): string | null {
  if (getBuilderRenderMode() !== 'game' || emberFolkOf(npc.id)) return null;
  const life = lifeAt(npc, villagerClock(npc.name, seconds).day);
  if (!life) return null;
  const hours = `sleeps about ${clock(BEDTIME_H + life.drift)} to ${clock(wakeHour(npc.name) + life.drift)}`;
  return [
    `Health ${Math.round(life.health * 100)}%`,
    life.drift >= OWL_H ? `night owl, ${hours}` : hours,
    ...(life.keeping >= CALLING ? ['drawn to keeping the bar'] : []),
  ].join(' · ');
}
