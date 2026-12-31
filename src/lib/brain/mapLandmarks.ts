/**
 * mapLandmarks — the named places a map should show, in Earth-local space.
 *
 * Every entry is read from the live world sources (village site frame,
 * volcano organ, builder blocks, chicken flocks), so the map shows what
 * is really there. Positions are Earth-local unit normals, ready for
 * `mapProjection.projectToMap`.
 */
import { EARTH_RADIUS, getEarthLocalSiteFrame, getEarthPoseTime, SHARED_VILLAGE_ISLAND_ANCHOR, type Vec3 } from './earth';
import { getBuilderBlockEngine, type BuilderBlock } from './builderBlockEngine';
import { getVolcanoOrgan, SHARED_VOLCANO_ANCHOR_ID } from './volcanoOrgan';
import { FIRE_PIT_ID } from './prefabHouseCatalog';
import { settledColonies } from './nature/wildHives';
import { getHens } from './land/chickens';
import { VILLAGE_CENTRE } from './npc/villageSite';
import { isFireLit } from '@/lib/world/fireStore';
import { dragonHabitat } from './dragons';
import { EMBER_ISLE_CENTRE, EMBER_ISLE_NAME } from './emberIsle/emberIsleSite';
import { NEWCOMERS, hasLanded } from './evolution/newcomers';
import { FIRST_MEADOW_ID, FIRST_SHORE_ID, knownMeadows, knownNewcomerSites, knownShores } from './evolution/shore';
import { landHoldings, tangentToNormal } from '@/lib/world/landFences';
import type { LandWorldId } from '@/lib/world/landGrid';
import { landClaimsVersion } from '@/lib/world/landClaimsStore';
import { loadLandPlots } from '@/lib/world/landPlots';

export type LandmarkKind = 'home' | 'volcano' | 'bar' | 'firePit' | 'hive' | 'nest' | 'mountain' | 'dragonRoost' | 'land' | 'firstWalkers' | 'firstPlants' | 'npcVillage' | 'emberIsle' | 'house' | 'raven';

export interface MapLandmark {
  kind: LandmarkKind;
  /** Stable key (for de-duplication and React-free diffing). */
  key: string;
  /** Earth-local unit normal. */
  n: Vec3;
  /** Short name shown beside the icon. */
  label: string;
  /** Fire pits only: burning right now. */
  lit?: boolean;
}

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Earth-local unit normal under a builder block (its anchor frame + tangent offset). */
export function blockLocalNormal(b: Pick<BuilderBlock, 'anchorPeerId' | 'rightOffset' | 'forwardOffset'>): Vec3 {
  const lf = getEarthLocalSiteFrame(b.anchorPeerId);
  return normalize([
    lf.normal[0] * EARTH_RADIUS + lf.forward[0] * b.forwardOffset + lf.right[0] * b.rightOffset,
    lf.normal[1] * EARTH_RADIUS + lf.forward[1] * b.forwardOffset + lf.right[1] * b.rightOffset,
    lf.normal[2] * EARTH_RADIUS + lf.forward[2] * b.forwardOffset + lf.right[2] * b.rightOffset,
  ]);
}

/** Earth-local normal of home: the shared village, where everyone spawns. */
export function getHomeNormal(): Vec3 {
  return getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR).normal;
}

/** A piece of land on some world: `n` is in that world's own frame. */
export interface OwnLandMark extends MapLandmark { world: LandWorldId }

let ownLandCache: { key: string; marks: OwnLandMark[]; earth: OwnLandMark[] } | null = null;

/** One marker for each separate piece of land `ownerId` holds, on every world. */
export function getOwnLand(ownerId: string): OwnLandMark[] {
  return ownLand(ownerId).marks;
}

/** The same on the Earth only, for the Earth's map. */
export function getOwnLandLandmarks(ownerId: string): MapLandmark[] {
  return ownLand(ownerId).earth;
}

function ownLand(ownerId: string): NonNullable<typeof ownLandCache> {
  const plots = loadLandPlots();
  const key = `${ownerId}|${landClaimsVersion()}|${plots.length}`;
  if (ownLandCache?.key !== key) {
    const marks = landHoldings(plots.filter((p) => p.ownerId === ownerId)).map((h): OwnLandMark => ({
      kind: 'land', key: `land:${h.key}`, world: h.world, n: tangentToNormal(h.centre.tx, h.centre.tz), label: 'Your land',
    }));
    ownLandCache = { key, marks, earth: marks.filter((m) => m.world === 'earth') };
  }
  return ownLandCache;
}

/** Every landmark currently in the world. Each source is best-effort. */
export function getMapLandmarks(now = Date.now()): MapLandmark[] {
  const out: MapLandmark[] = [];
  const attempt = (fn: () => void) => { try { fn(); } catch { /* source not ready */ } };

  attempt(() => out.push({ kind: 'home', key: 'home', n: getHomeNormal(), label: 'Home' }));
  attempt(() => out.push({
    kind: 'npcVillage', key: 'npc-village', n: tangentToNormal(VILLAGE_CENTRE.tx, VILLAGE_CENTRE.tz), label: 'NPC village',
  }));
  attempt(() => out.push({ kind: 'dragonRoost', key: 'polar-dragon-roost', n: dragonHabitat(), label: "Ember's Throne" }));
  out.push({ kind: 'emberIsle', key: 'ember-isle', n: EMBER_ISLE_CENTRE, label: EMBER_ISLE_NAME });
  attempt(() => {
    for (const s of knownShores()) {
      out.push({ kind: 'firstWalkers', key: s.id, n: s.home, label: s.id === FIRST_SHORE_ID ? 'First walkers' : 'Walkers' });
    }
  });
  attempt(() => {
    // Only the first meadow and the one on the village island: eight more pins would crowd the map.
    for (const m of knownMeadows()) {
      if (m.id === FIRST_MEADOW_ID) out.push({ kind: 'firstPlants', key: m.id, n: m.home, label: 'First plants' });
      else if (m.nearVillage) out.push({ kind: 'firstPlants', key: m.id, n: m.home, label: 'Plants' });
    }
  });
  attempt(() => {
    // Each newcomer once it has landed: where it came ashore, and its place on the village island.
    const seconds = getEarthPoseTime();
    for (const s of knownNewcomerSites()) {
      if (!hasLanded(s, seconds) || !(s.id.endsWith('-first') || s.nearVillage)) continue;
      const label = NEWCOMERS.find((c) => s.id.startsWith(`${c.id}-`))!.label;
      out.push({ kind: s.env.rooted ? 'firstPlants' : 'firstWalkers', key: s.id, n: s.home, label });
    }
  });
  attempt(() => out.push({
    kind: 'volcano', key: 'volcano', n: getVolcanoOrgan(SHARED_VOLCANO_ANCHOR_ID).centerNormal, label: 'Volcano',
  }));

  attempt(() => {
    // This is the Earth's map.
    const blocks = getBuilderBlockEngine().listBlocks((b) => !getEarthLocalSiteFrame(b.anchorPeerId).world);
    // The bar is many pieces; show one icon at the middle of its counters.
    const counters = blocks.filter((b) => b.kind === 'bar-counter');
    // Players build bars too: one icon each, by the site their pieces stand on.
    for (const site of new Set(counters.map((b) => b.anchorPeerId))) {
      const sum: Vec3 = [0, 0, 0];
      for (const b of counters.filter((c) => c.anchorPeerId === site)) {
        const n = blockLocalNormal(b);
        sum[0] += n[0]; sum[1] += n[1]; sum[2] += n[2];
      }
      out.push({ kind: 'bar', key: site.startsWith('bar-site:') ? `bar:${site}` : 'bar', n: normalize(sum), label: 'Bar' });
    }
    for (const b of blocks) {
      if (b.kind === FIRE_PIT_ID) {
        out.push({ kind: 'firePit', key: `fire:${b.id}`, n: blockLocalNormal(b), label: 'Fire pit', lit: isFireLit(b.id, now) });
      } else if (b.kind === 'hive' && b.meta?.wild !== true) {
        out.push({ kind: 'hive', key: `hive:${b.id}`, n: blockLocalNormal(b), label: 'Hive' });
      } else if (b.kind === 'mountain') {
        out.push({ kind: 'mountain', key: `mountain:${b.id}`, n: blockLocalNormal(b), label: 'Mountain' });
      }
    }
  });

  // The hives the village's queens have spread to, near and far (`nature/wildHives.ts`).
  attempt(() => {
    for (const { colony, n } of settledColonies(getEarthPoseTime())) {
      out.push({ kind: 'hive', key: `hive:${colony.id}`, n, label: 'Hive' });
    }
  });

  attempt(() => {
    const seen = new Set<string>();
    for (const h of getHens()) {
      if (seen.has(h.flock)) continue;
      seen.add(h.flock);
      out.push({ kind: 'nest', key: `nest:${h.flock}`, n: h.nest, label: 'Nest' });
    }
  });

  return out;
}
