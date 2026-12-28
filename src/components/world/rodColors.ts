/** rodColors — what a fishing rod looks like, by what it was drawn from in the Lab. */
import { getToolAny } from '@/lib/brain/toolCatalog';
import { VILLAGE_SHARK_ROD, VILLAGE_SHARK_ROD_ID, readRodMix, rodMaterialsByUse } from '@/lib/brain/sea/rodCraft';
import { getLabMaterial } from '@/lib/remix/labMaterials';

const PLAIN = { pole: '#b98a4a', grip: '#5a3a22', reel: '#8d949c' };

/** The pole is what the rod is mostly made of, the reel the next most, the grip the third. */
export function rodColors(prefabId: string | undefined): typeof PLAIN {
  const mix = prefabId === VILLAGE_SHARK_ROD_ID ? VILLAGE_SHARK_ROD : prefabId ? readRodMix(getToolAny(prefabId)?.rod) : null;
  if (!mix) return PLAIN;
  const [pole, reel, grip] = rodMaterialsByUse(mix).map((id) => getLabMaterial(id).color);
  return { pole: pole ?? PLAIN.pole, reel: reel ?? PLAIN.reel, grip: grip ?? PLAIN.grip };
}
