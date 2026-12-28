/**
 * Runs the meeting or Roleplay game the member is in, on every page: the whole
 * room on its own page, and a small bar with the call's window everywhere else.
 * It is one component throughout, so moving between pages never touches the call.
 */
import { lazy, Suspense, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useP2PContext } from '@/contexts/P2PContext';
import { useAuth } from '@/hooks/useAuth';
import { endMeetingCall, hasOwnCall, setMeetingCallAside, useMeetingCallState, type MeetingCall } from '@/lib/meeting/meetingCall';
import {
  isRemovedFromMeeting, startHosting, useMeetingModeration,
} from '@/lib/meeting/meetingModeration';
import { meetingRoomId, meetingTitle, parseMeetingPath } from '@/lib/meeting/meetingRoom';
import { ROLEPLAY_PATH } from '@/lib/roleplay/roleplayPath';
import { useLiveRoomBinding } from '@/lib/streaming/spectatedLiveRoomStore';

const RoleplayGame = lazy(() => import('@/components/roleplay/RoleplayGame').then((m) => ({ default: m.RoleplayGame })));
const MeetingRoom = lazy(() => import('./MeetingRoom').then((m) => ({ default: m.MeetingRoom })));

export function MeetingCallHost(): JSX.Element | null {
  const call = useMeetingCallState();
  const { user } = useAuth();
  const { pathname } = useLocation();
  const live = useLiveRoomBinding();
  // Taking part in a live room, unlike seeing one in the feed, is another call.
  const over = !user || hasOwnCall(pathname) || (!!live.roomId && live.audio);
  useEffect(() => { if (call && over) setMeetingCallAside(call.roomId); }, [call, over]);
  // Gone in the same render that shows the other page, so this call lets go of its devices before that one starts.
  if (!call || over) return null;
  return (
    <Suspense fallback={null}>
      {call.kind === 'meeting' ? <RunningCall key={call.roomId} call={call} pathname={pathname} /> : (
        <RoleplayGame
          key={`${user.id} ${call.roomId}`}
          user={user}
          roomId={call.roomId}
          selfPeerId={call.selfPeerId}
          character={call.character}
          startWithMic={call.startWithMic}
          away={pathname.replace(/\/$/, '') !== ROLEPLAY_PATH}
          onLeave={() => endMeetingCall(call.roomId)}
        />
      )}
    </Suspense>
  );
}

function RunningCall({ call, pathname }: { call: MeetingCall; pathname: string }) {
  const { address, roomId, startWithMic } = call;
  const { user } = useAuth();
  const { getPeerId } = useP2PContext();
  const selfPeerId = getPeerId();
  const isHost = selfPeerId === address.hostPeerId;
  useEffect(() => (isHost ? startHosting(roomId) : undefined), [isHost, roomId]);

  const list = useMeetingModeration(roomId);
  const removed = !isHost && list.seq > 0 && !!selfPeerId && isRemovedFromMeeting(roomId, selfPeerId, user?.id);
  useEffect(() => { if (removed) endMeetingCall(roomId); }, [removed, roomId]);
  if (removed) return null;

  const here = parseMeetingPath(pathname);
  return (
    <MeetingRoom
      address={address}
      roomId={roomId}
      title={meetingTitle(address.name)}
      isHost={isHost}
      startWithMic={startWithMic}
      away={!here || meetingRoomId(here) !== roomId}
      onLeave={() => endMeetingCall(roomId)}
    />
  );
}

export default MeetingCallHost;
