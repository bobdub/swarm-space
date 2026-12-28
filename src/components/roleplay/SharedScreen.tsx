import { X } from 'lucide-react';
import type { AvPerson } from '@/components/av/avPeople';
import { TileVideo } from '@/components/av/TileVideo';
import { Button } from '@/components/ui/button';

/** Somebody's shared screen, over the whole board. */
export function SharedScreen({ person, name, onClose }: { person: AvPerson; name: string; onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-black">
      <div className="flex items-center justify-between px-3 py-1 text-sm">
        {person.isSelf ? 'Your screen' : `${name}'s screen`}
        <Button size="icon" variant="ghost" aria-label="Back to the board" onClick={onClose}><X className="h-5 w-5" /></Button>
      </div>
      <TileVideo
        stream={person.screen!}
        muted
        screenOf={person.isSelf ? undefined : person.id}
        screenView="full"
        className="min-h-0 w-full flex-1 object-contain"
      />
    </div>
  );
}
