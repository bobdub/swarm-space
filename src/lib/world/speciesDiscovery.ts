/**
 * speciesDiscovery — meeting an evolved species: it is entered in the
 * Discovered wiki the first time, and connected peers are asked for its name.
 */
import { toast } from 'sonner';
import { networkNow } from '@/lib/time/networkClock';
import { traitsOfEvolved, type EvolvedBody } from '@/lib/world/evolvedHarvest';
import { requestSpeciesName } from '@/lib/world/speciesNameLookup';
import { recordDiscovery, speciesLabel } from '@/lib/world/speciesNamesStore';

const TOAST_ID = 'species-discovered';

/** Enter the body's species in the wiki if it is new, and say so. True when it was new. */
export function discoverEvolved(body: EvolvedBody): boolean {
  const traits = traitsOfEvolved(body);
  if (!traits || !recordDiscovery(body.speciesId, traits, networkNow())) return false;
  requestSpeciesName(body.speciesId);
  toast.success(`Discovered: ${speciesLabel(body.speciesId)}`, {
    id: TOAST_ID, description: 'See it in the Discovered tab of the Builder panel.',
  });
  return true;
}

/** A click or tap on an evolved body with a tool in hand. */
export function clickEvolved(body: EvolvedBody): void {
  if (discoverEvolved(body)) return;
  requestSpeciesName(body.speciesId);
  toast.message(speciesLabel(body.speciesId), { id: TOAST_ID, description: 'In your Discovered tab.' });
}
