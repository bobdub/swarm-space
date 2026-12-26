/**
 * DeletedBuildingsCard — the player's buildings deleted in the last 30 days,
 * each with a button to put it back (`deletedBuildings.ts`).
 */
import { useEffect, useState } from 'react';
import { Undo2 } from 'lucide-react';
import { putBackWithNotice } from '@/components/world/DeleteBuildingDialog';
import { getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { listDeletedBuildings, subscribeDeletedBuildings, type DeletedBuilding } from '@/lib/world/deletedBuildings';
import { subscribePlacements } from '@/lib/world/worldPlacementsStore';

const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function DeletedBuildingsCard() {
  const [list, setList] = useState<DeletedBuilding[]>([]);
  useEffect(() => {
    const read = () => setList(listDeletedBuildings());
    const offs = [subscribePlacements(read), subscribeDeletedBuildings(read)];
    return () => offs.forEach((off) => off());
  }, []);

  if (!list.length) return null;
  return (
    <section aria-label="Deleted buildings" className="rounded-lg border border-border/40 bg-muted/20 p-2" data-testid="deleted-buildings">
      <h3 className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        <Undo2 className="h-3 w-3" aria-hidden="true" /> Deleted buildings
      </h3>
      <ul className="max-h-48 space-y-1 overflow-y-auto">
        {list.map((d) => (
          <li key={d.record.placementId} className="flex items-center justify-between gap-2 text-[12px]">
            <span className="min-w-0">
              <span className="text-foreground">{getPrefab(d.record.prefabId)?.label ?? 'Building'}</span>{' '}
              <span className="text-muted-foreground">deleted {when(d.deletedAt)}</span>
              {d.rebuilt && (
                <span className="block text-[11px] text-muted-foreground">
                  Comes back where it was first built, with its posts. Turn it with Move if it faces the wrong way.
                </span>
              )}
            </span>
            <button
              type="button"
              onClick={() => { void putBackWithNotice(d); }}
              className="min-h-9 shrink-0 rounded-full bg-primary px-3 text-[12px] font-semibold text-primary-foreground"
            >
              Put back
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
