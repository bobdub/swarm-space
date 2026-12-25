import { Navigate, useLocation, useParams } from 'react-router-dom';
import { MeetingLobby } from '@/components/meeting/MeetingLobby';
import { MeetingEntry } from '@/components/meeting/MeetingEntry';
import { MEETING_LOBBY_PATH, meetingPath, meetingRoomId, OLD_MEETING_PATH, parseMeetingPath } from '@/lib/meeting/meetingRoom';

/** `/meetings` starts a meeting; `/meetings/<room>/<host peer id>` is one. */
export default function Meeting() {
  const { roomName = '', peerId } = useParams();
  if (!peerId) return <MeetingLobby initialName={roomName} />;
  const address = parseMeetingPath(meetingPath({ name: roomName, hostPeerId: peerId }));
  if (!address) return <MeetingLobby initialName={roomName} brokenLink />;
  const roomId = meetingRoomId(address);
  return <MeetingEntry key={roomId} address={address} roomId={roomId} />;
}

/** A link from when meetings were at `/chat`: the same address under `/meetings`. */
export function OldMeetingLink() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={`${MEETING_LOBBY_PATH}${pathname.slice(OLD_MEETING_PATH.length)}${search}${hash}`} replace />;
}
