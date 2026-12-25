import { useEffect } from 'react';
import { startAvPriority } from '@/lib/streaming/avPriority';

/** App-level: calls keep their priority on every page. Renders nothing. */
export function AvPriorityHost(): null {
  useEffect(() => startAvPriority(), []);
  return null;
}
