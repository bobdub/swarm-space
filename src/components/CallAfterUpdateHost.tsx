/**
 * Update Now reloads the page, which ends the call. This notes the Brain room
 * or meeting the member was in, and joins it again on the new version.
 */
import { useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { getBrainSyncRoom, syncBrainRoom } from '@/lib/brain/brainSyncStore';
import { BRAIN_ROOM_ID } from '@/lib/chat/networkChatRoom';
import { getMeetingCall, startMeetingCall } from '@/lib/meeting/meetingCall';
import { BRAIN_CHANNEL, enterChannel, projectChannel, type Channel } from '@/lib/channels/channelStore';
import { onBeforeUpdate } from '@/lib/p2p/appVersion';
import { notePrivateProjectRoom, projectIdForRoom } from '@/lib/p2p/privateProjectRooms';
import { forgetKeptCall, keepCall, readKeptCall } from '@/lib/session/callAfterUpdate';
import { get } from '@/lib/store';
import { getExistingWebRTCManager, getWebRTCManager } from '@/lib/webrtc/manager';

const inCall = () => getBrainSyncRoom() !== null || getMeetingCall() !== null;

/** The channel a Brain room belongs to. A private project's room must be known as private before anything is sent to it. */
async function readyChannel(roomId: string): Promise<Channel | null> {
  if (roomId === BRAIN_ROOM_ID) return BRAIN_CHANNEL;
  const projectId = projectIdForRoom(roomId);
  const project = projectId ? await get<{ id: string; name?: string }>('projects', projectId).catch(() => undefined) : undefined;
  if (!project) return null;
  notePrivateProjectRoom(project);
  return projectChannel(project.id, project.name);
}

export function CallAfterUpdateHost(): null {
  const { user } = useAuth();
  const userId = user?.id;
  const username = user?.username;

  useEffect(() => {
    if (!userId) return;
    return onBeforeUpdate(() => {
      const manager = getExistingWebRTCManager();
      if (!manager) return;
      const muted = manager.isSelfMuted();
      const meeting = getMeetingCall();
      const roomId = getBrainSyncRoom();
      if (meeting?.kind === 'meeting') {
        keepCall(userId, { kind: 'meeting', address: meeting.address, startWithMic: !muted && manager.hasLiveAudioTrack() });
      } else if (roomId) {
        keepCall(userId, { kind: 'brain', roomId, muted });
      }
    });
  }, [userId]);

  useEffect(() => {
    if (!userId || !username) return;
    const kept = readKeptCall(userId);
    if (!kept) return;
    // The call layer reads the kept mute as it is made, so it comes before the note goes.
    getWebRTCManager(userId, username);
    forgetKeptCall();
    if (inCall()) return;
    if (kept.kind === 'meeting') { startMeetingCall(kept.address, kept.startWithMic); return; }
    void readyChannel(kept.roomId).then((channel) => {
      if (!channel || inCall()) return;
      enterChannel(channel);
      syncBrainRoom(kept.roomId);
    });
  }, [userId, username]);

  return null;
}
