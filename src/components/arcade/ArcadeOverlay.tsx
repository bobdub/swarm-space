import { useState } from 'react';
import { ArcadeDialog } from './ArcadeDialog';
import { ArcadeScreens } from './ArcadeScreens';

/** The arcade's screens over the room, opened from a cabinet or the desk. */
export function ArcadeOverlay({ start, onClose }: { start: string; onClose: () => void }) {
  const [at, setAt] = useState(start);
  return (
    <ArcadeDialog title="Arcade" closeLabel="Close" onClose={onClose}>
      <ArcadeScreens at={at} onGo={setAt} playNow={at === start} />
    </ArcadeDialog>
  );
}
