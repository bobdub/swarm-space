import { useSyncExternalStore } from 'react';
import type { LiveRoomView } from '@/lib/brain/variants';
import { getFloatingLiveDock, setFloatingLiveDock, subscribeFloatingLiveDock } from '@/lib/streaming/floatingLiveDockStore';
import { mayShareScreen } from '@/lib/streaming/liveRoom';
import type { StreamRoom } from '@/types/streaming';
import { useAuth } from './useAuth';

/** What a Brain page needs of the live room it is bound to; its Chat button opens and closes the live window. */
export function useLiveRoomView(room: StreamRoom | null): LiveRoomView | undefined {
  const { user } = useAuth();
  const dockedRoomId = useSyncExternalStore(subscribeFloatingLiveDock, getFloatingLiveDock, () => null)?.roomId;
  if (!room) return undefined;
  const chatOpen = dockedRoomId === room.id;
  return {
    mayShareScreen: mayShareScreen(room, user?.id),
    chatOpen,
    toggleChat: () => setFloatingLiveDock(chatOpen ? null : { roomId: room.id, room, title: room.title }),
  };
}
