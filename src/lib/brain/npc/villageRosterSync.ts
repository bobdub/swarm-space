/**
 * villageRosterSync — keeps the villagers on this device the ones the
 * shared roster names (`villageRoster.ts`): those who have died or were
 * never in it leave, those missing join, and everyone's age is set.
 */
import { EARTH_EPOCH_MS, getEarthPoseTime } from '@/lib/brain/earth';
import { despawnNpc, spawnNpc } from './npcEngine';
import { emitNpcDecision } from './npc.bus';
import { listNpcs, update } from './npcRegistry';
import { npcIdForName } from './npcIdentity';
import { clearNpcSignalMemo } from './npcSignals';
import { ageYearsAt, villagersAt } from './villageRoster';

/** Shared epoch ms, from the same clock the villagers' routine runs on. */
export function villageMs(): number {
  return EARTH_EPOCH_MS + getEarthPoseTime() * 1000;
}

/** Bring the registry in step with the shared roster at epoch `ms`. Returns the names that joined. */
export function syncVillageRoster(anchorPeerId: string, ms: number = villageMs()): string[] {
  const roster = villagersAt(ms);
  const here = new Map(listNpcs().map((n) => [n.id, n]));
  const named = new Set(roster.map((v) => npcIdForName(v.name)));

  // First those who leave, so their plots are free for whoever joins.
  for (const id of here.keys()) {
    if (named.has(id)) continue;
    despawnNpc(id);
    clearNpcSignalMemo(id);
    emitNpcDecision({ npcId: id, verb: 'die', qDelta: 0 });
  }

  const joined: string[] = [];
  for (const v of roster) {
    const ageYears = ageYearsAt(v, ms);
    const npc = here.get(npcIdForName(v.name));
    if (npc) {
      if (npc.ageYears !== ageYears) update({ ...npc, ageYears });
      continue;
    }
    const res = spawnNpc({
      name: v.name, sex: v.sex, seed: v.seed, homePlot: v.homePlot, ageYears,
      bornAt: new Date(v.bornMs).toISOString(), anchorPeerId,
    });
    if (res.ok) joined.push(v.name);
    else if (res.ok === false) console.warn('[npcVillage] could not add', v.name, res.reason);
  }
  return joined;
}
