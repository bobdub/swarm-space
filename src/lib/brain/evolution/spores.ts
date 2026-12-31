/**
 * The spores that grew by the paths of Ember's Brew, where MindsGaming's story
 * has mushrooms. The owner asked on 1 January 2027 that they be governed by
 * evolution like everything else, not put there.
 *
 * On 31 December 2026 (SPORE_EPOCH) the wind took spores from the meadows'
 * mushrooms, which arose there by themselves (`firstPlant.ts`). `findSpores`
 * says whose took hold: of the settled mushrooms able to live and out-breed
 * their deaths at a bed, the one that lives most by absorbing, and at each bed
 * a species that no bed before it has. From there each goes its own way.
 *
 * The result is recorded so that a device need not search; the tests search
 * again. That epoch is before the first death by a player, so what players
 * kill cannot change it. It has passed: never change what is recorded here.
 */
import { LANDING_SHARE, LAND_SPECIES_MIN_EPOCHS } from './constants';
import type { NurseryEnv } from './environment';
import { isMushroom } from './firstPlant';
import type { Lander } from './firstWalker';
import { canSettle, genesisCheckpoint, stepCheckpoint, type Lineage } from './lineage';
import { DERIVED, D_PHENO, derive } from './model';

/** 31 December 2026, 00:00 UTC. */
export const SPORE_EPOCH = 4182;

/** `nurseryId` is the meadow it came from. */
export function findSpores(meadows: ReadonlyArray<{ id: string; env: NurseryEnv }>, beds: readonly NurseryEnv[]): Lander[] {
  const living: Array<{ id: string; l: Lineage }> = [];
  const d = new Float64Array(DERIVED);
  for (const m of meadows) {
    let cp = genesisCheckpoint(m.env);
    while (cp.epoch < SPORE_EPOCH) cp = stepCheckpoint(cp, m.env);
    for (const l of cp.lineages) {
      derive(l.genome, 0, m.env, d, 0);
      if (l.viableEpochs >= LAND_SPECIES_MIN_EPOCHS && isMushroom(d)) living.push({ id: m.id, l });
    }
  }
  const out: Lander[] = [];
  for (const bed of beds) {
    let best: (typeof living)[number] | null = null;
    let least = Infinity;
    for (const s of living) {
      if (out.some((o) => o.speciesId === s.l.speciesId) || !canSettle(s.l.genome, bed, LANDING_SHARE)) continue;
      derive(s.l.genome, 0, bed, d, 0);
      const makes = d[D_PHENO + 1];
      if (makes < least || (makes === least && best && s.l.id < best.l.id)) { best = s; least = makes; }
    }
    if (!best) continue;
    const { id, l } = best;
    out.push({
      nurseryId: id, epoch: SPORE_EPOCH, lineageId: l.id, speciesId: l.speciesId, generation: l.generation, depth: l.depth,
      genome: Array.from(l.genome), traits: Array.from(l.traits),
    });
  }
  return out;
}

/** In the order of the beds (`EMBER_MUSHROOMS`). */
export const SPORES: readonly Lander[] = [
  { nurseryId: 'meadow-nursery-70', epoch: SPORE_EPOCH, lineageId: 1979996860, speciesId: 2765218286, generation: 24031, depth: 56,
    genome: [
      0.5439409800067017, 0.9687724094844335, 0.1762077862786272, 0.14546197314511458,
      0.9824646747068162, 0.9907227671327503, 0.5494631457364112, 0.9046181573369242,
      0.7035784456290195, 0.17811269816941988, 0.4859810276603346, 0.3062140849825685,
      0.7178591948376168, 0.7209492200049448, 0.8745094013079164, 0.43579627277536925,
    ],
    traits: [
      0.30652017266040527, 0.8370260408077116, 0.4276157984477938, 0.12617493152652326,
      0.6041413920606022, 0.2907246723642779, 0.7045549458463864, 0.8064066117312093,
      0.8321217937533055, 0.22907406165504768, 0, 0.6768350676046104,
      0.35378856811854065, 0.17353518280874994, 0.5798994235846265, 0.2631717832809166,
    ] },
  { nurseryId: 'meadow-nursery-70', epoch: SPORE_EPOCH, lineageId: 1684479330, speciesId: 1506981855, generation: 24034, depth: 57,
    genome: [
      0.5855171265083936, 1, 0.10694307846464729, 0.20696849329173184,
      0.8693607632536795, 0.9784265464984673, 0.46040844384662416, 0.6986486125624533,
      0.5524987085339811, 0.06140277263366431, 0.3042250098593515, 0.11954150822708559,
      0.9987339714363186, 0.563057952914215, 0.5921470263609975, 0.22493664031095206,
    ],
    traits: [
      0.3901414040734718, 0.01353432464597436, 0.5119034062123047, 0.0003099688257760663,
      0.9429168047574473, 0.6929945020575123, 0.6778370778824057, 0.8511492340064187,
      0.969172476364543, 0.7650160337755593, 0.05343451255483583, 0.8946098773355108,
      0.28920271630431416, 0.3034100408091722, 0.39105907619380675, 0,
    ] },
  { nurseryId: 'meadow-nursery-70', epoch: SPORE_EPOCH, lineageId: 1423831896, speciesId: 4076628495, generation: 24027, depth: 57,
    genome: [
      0.6424318659045289, 1, 0.17685524635486194, 0.21825885671468753,
      1, 0.9782055367877214, 0.600229856364535, 1,
      0.8734990649426517, 0.253556290422394, 0.4677130810625627, 0.4006485745160923,
      0.8027356584128739, 0.812242780912912, 0.7023969820304997, 0.5881553076819926,
    ],
    traits: [
      0.40715995307867886, 0.8357558449241043, 0.5198790987211525, 0.08498342923878392,
      0.5936575557131462, 0.23040329576213608, 0.6883447972206067, 1,
      0.766831455334437, 0.29870952733700074, 0.12874050641990928, 0.7377563860724771,
      0.2248811154070593, 0.20744779883002856, 0.3661046962779522, 0.3306609706527147,
    ] },
  { nurseryId: 'meadow-nursery-70', epoch: SPORE_EPOCH, lineageId: 165013539, speciesId: 1276476322, generation: 24034, depth: 53,
    genome: [
      0.7325595933422311, 0.8272033963341823, 0.4448006984885829, 0.26359794376287554,
      0.699517426507769, 0.8163499025848593, 0.5240596757836206, 0.9673053575033576,
      0.5508044589921184, 0.1751962100402621, 0.5089895806751888, 0.29631668440068387,
      0.9981408881781589, 0.8191394709265373, 0.9144988312994954, 0.5473066153288828,
    ],
    traits: [
      0.28553210855631933, 0.9009737692618862, 0.5443262936404585, 0.08791412604087781,
      0.8060591841712705, 0.2881952293934867, 0.7129955895067639, 0.9771301165672414,
      0.8079456082044124, 0, 4.072265537203988e-05, 0.5605326156920032,
      0.48591776473181025, 0.2700164283463409, 0.5059598062022975, 0.36989411872571526,
    ] },
  { nurseryId: 'meadow-nursery-70', epoch: SPORE_EPOCH, lineageId: 134389636, speciesId: 2736663752, generation: 24034, depth: 58,
    genome: [
      0.47486650199023617, 1, 0.1979301079530984, 0.3001150822068091,
      0.9656948253416102, 0.9354431219333479, 0.5776136424221611, 0.804868191408467,
      0.546059130445147, 0.1575404530577832, 0.4470924702996028, 0,
      1, 0.6296787662847732, 0.5861692715372219, 0.31698592947279347,
    ],
    traits: [
      0.4534523199095577, 0, 0.17863482972943023, 0,
      0.8279893301013246, 0.4400317288306032, 0.6540390558609502, 0.7975753886220076,
      0.9240618260507198, 0.6809543088781298, 0.14214303079141696, 1,
      0.3020446056081063, 0.03401196845992743, 0.5353459375004543, 0,
    ] },
];
