import { useEffect, useState } from 'react';
import { isGhost, subscribeLife } from '@/lib/brain/life/lifeStore';

/** Is the local player a ghost right now (Health 0, `lib/brain/life`)? */
export function useIsGhost(): boolean {
  const [ghost, setGhost] = useState(isGhost);
  useEffect(() => subscribeLife((s) => setGhost(s.ghost)), []);
  return ghost;
}
