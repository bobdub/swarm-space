/**
 * DeleteBuildingDialog — asks before a placed building or piece is deleted,
 * and offers Undo once it is.
 */
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { TRADING_STAND_ID, getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { canPutBack, deleteBuilding, putBackBuilding, type DeletedBuilding } from '@/lib/world/deletedBuildings';
import type { PlacementRecord } from '@/lib/world/worldPlacementsStore';
import { toast } from 'sonner';

/** Put it back, and say how that went. */
export async function putBackWithNotice(entry: DeletedBuilding): Promise<void> {
  const label = getPrefab(entry.record.prefabId)?.label ?? 'Building';
  const done = await putBackBuilding(entry);
  if (done.ok === false) toast.error(done.reason);
  else toast.success(`${label} is back where it stood.`);
}

function whatHappens(prefabId: string): string {
  if (canPutBack(prefabId)) return 'It disappears for everyone, with anything on its walls. You can put it back for 30 days: open the hammer, then Options.';
  if (prefabId === TRADING_STAND_ID) return 'It disappears for everyone. What it holds is kept, and waits for the next stand you build.';
  return 'It disappears for everyone, and cannot be put back.';
}

export function DeleteBuildingDialog({ record, onDeleted, onClose }: {
  record: PlacementRecord;
  onDeleted: (record: PlacementRecord) => void;
  onClose: () => void;
}) {
  const label = getPrefab(record.prefabId)?.label ?? 'building';
  const remove = async () => {
    const kept = await deleteBuilding(record.placementId);
    onDeleted(record);
    if (kept) {
      toast(`${label} deleted.`, {
        duration: 15_000,
        action: { label: 'Undo', onClick: () => { void putBackWithNotice(kept); } },
      });
    }
  };
  return (
    <AlertDialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <AlertDialogContent className="max-w-sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete your {label}?</AlertDialogTitle>
          <AlertDialogDescription>{whatHappens(record.prefabId)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            onClick={() => { void remove(); }}
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
