/**
 * BarNameDialog — the builder of a Blank Bar writes the name on its sign.
 */
import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { STRUCTURE_NAME_MAX, cleanStructureName } from '@/lib/world/structureRules';
import { patchLocalPlacementMeta, type PlacementRecord } from '@/lib/world/worldPlacementsStore';

export function BarNameDialog({ record, onClose }: { record: PlacementRecord; onClose: () => void }) {
  const [name, setName] = useState(() => cleanStructureName(record.structureName));
  const clean = cleanStructureName(name);
  const save = async () => {
    if (!clean) return;
    const saved = await patchLocalPlacementMeta(record.placementId, { structureName: clean });
    if (saved) toast.success(`The sign now reads "${clean}".`);
    else toast.error('Only the builder can name this bar.');
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Name your bar</DialogTitle>
          <DialogDescription>It goes on the sign over the door and behind the counter, for everyone to see.</DialogDescription>
        </DialogHeader>
        <div role="form" aria-label="Name your bar" className="flex flex-col gap-3">
          <Input
            autoFocus
            value={name}
            maxLength={STRUCTURE_NAME_MAX}
            aria-label="Bar name"
            placeholder="The Sleepy Quasar"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation(); // typing must not walk the avatar
              if (e.key === 'Enter') void save();
            }}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>Later</Button>
            <Button type="button" disabled={!clean} onClick={() => { void save(); }}>Paint the sign</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
