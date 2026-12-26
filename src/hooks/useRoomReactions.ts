import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { useMutedPeers } from '@/lib/brain/mutedPeersStore';
import { MAX_REACTIONS_EACH, readReaction, reactionLine, tallyReactions, type ReactionTally, type SaidReaction } from '@/lib/chat/reactions';
import { brainDisplayName } from '@/lib/preview/guestAccess';
import {
  getLocalMeshPeerId, getRoomReactions, onRoomReactions, sendRoomChatMessage, type RoomChatMessage,
} from '@/lib/streaming/webrtcSignalingBridge.standalone';

/** The id a line has on every device: its own, ahead of this mark, or the envelope's. */
export const chatLineId = ({ id, text }: Pick<RoomChatMessage, 'id' | 'text'>): string => {
  const mark = text.indexOf('\u0001');
  return mark > 0 ? text.slice(0, mark) : id;
};

/** Ask before giving another: says why not, or null. */
export const reactionRefusal = (tallies: readonly ReactionTally[], emoji: string): string | null =>
  !tallies.some((t) => t.emoji === emoji && t.mine) && tallies.filter((t) => t.mine).length >= MAX_REACTIONS_EACH
    ? `You can leave up to ${MAX_REACTIONS_EACH} reactions on one message.` : null;

/** Reactions to a room's messages, by message id. */
export function useRoomReactions(roomId: string | undefined) {
  const { user } = useAuth();
  const muted = useMutedPeers();
  const [lines, setLines] = useState<RoomChatMessage[]>([]);
  useEffect(() => {
    const refresh = () => setLines(roomId ? getRoomReactions(roomId) : []);
    refresh();
    return onRoomReactions((changed) => { if (changed === roomId) refresh(); });
  }, [roomId]);

  const reactions = useMemo(() => tallyReactions(lines.flatMap((m): SaidReaction[] => {
    if (muted.some((e) => (e.peerId && e.peerId === m.senderPeerId) || (e.userId && e.userId === m.senderUserId))) return [];
    const reaction = readReaction(m.text.slice(m.text.indexOf('\u0001') + 1));
    return reaction ? [{ ...reaction, id: m.id, ts: m.ts, userId: m.senderUserId ?? m.senderPeerId, name: m.senderUsername || m.senderPeerId.slice(0, 8) }] : [];
  }), user?.id), [lines, muted, user?.id]);

  const react = useCallback((target: string, emoji: string) => {
    if (!user || !roomId) return;
    const tallies = reactions.get(target) ?? [];
    const refusal = reactionRefusal(tallies, emoji) ?? (getLocalMeshPeerId() ? null : 'You are offline. Reactions need the mesh.');
    if (refusal) { toast.error(refusal); return; }
    const on = !tallies.some((t) => t.emoji === emoji && t.mine);
    sendRoomChatMessage(roomId, `${crypto.randomUUID()}\u0001${reactionLine({ target, emoji, on })}`, user.id, brainDisplayName(user));
  }, [user, roomId, reactions]);

  return { reactions, react };
}
