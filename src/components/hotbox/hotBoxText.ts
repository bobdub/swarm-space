import { toast } from 'sonner';
import { hotBoxInstructions, hotBoxUrl } from '@/lib/hotbox/hotboxInvite';
import { publicOrigin } from '@/lib/routing/publicOrigin';
import type { HotBoxShare } from '@/lib/hotbox/hotboxStore';
import { loadOrCreateNodeId } from '@/lib/p2p/nodeIdentity';

/** Time left, to the second once it is short: "6 days 23 h", "3 h 59 min", "12 min 5 s". */
export function timeLeft(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const [d, h, min] = [Math.floor(s / 86_400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60];
  if (d) return `${d} ${d === 1 ? 'day' : 'days'} ${h} h`;
  if (h) return `${h} h ${min} min`;
  return min ? `${min} min ${s % 60} s` : `${s} s`;
}

export const clockTime = (at: number): string =>
  new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Copies the link together with what the bot has to do. */
export async function copyInvite({ owner, id, draftId, expiresAt, secret }: HotBoxShare): Promise<void> {
  const url = hotBoxUrl(publicOrigin(), {
    hostPeerId: `peer-${loadOrCreateNodeId()}`, ownerId: owner, shareId: id, pageId: draftId, expiresAt, secret,
  });
  try {
    await navigator.clipboard.writeText(hotBoxInstructions(url, expiresAt));
    toast.success('Invite copied. Paste it to your bot.');
  } catch { toast.error("The invite couldn't be copied. Press Copy invite in the list to try again."); }
}
