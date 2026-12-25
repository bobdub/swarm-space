import { useParams } from 'react-router-dom';
import { MeetingLobby } from '@/components/meeting/MeetingLobby';
import { MeetingEntry } from '@/components/meeting/MeetingEntry';
import { meetingPath, meetingRoomId, parseMeetingPath } from '@/lib/meeting/meetingRoom';

/** `/chat` starts a meeting; `/chat/<room>/<host peer id>` is one. */
export default function Meeting() {
  const { roomName = '', peerId } = useParams();
  if (!peerId) return <MeetingLobby initialName={roomName} />;
  const address = parseMeetingPath(meetingPath({ name: roomName, hostPeerId: peerId }));
  if (!address) return <MeetingLobby initialName={roomName} brokenLink />;
  const roomId = meetingRoomId(address);
  return <MeetingEntry key={roomId} address={address} roomId={roomId} />;
}
