import { toast } from 'sonner';
import { unblock } from '@/lib/sites/siteStore';

/** Lift a block from a button, and say so if it could not be saved. */
export function liftBlock(id: string): void {
  const result = unblock(id);
  if (!result.ok) toast.error(result.message);
}
