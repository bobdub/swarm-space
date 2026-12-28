/**
 * Starts the channel picked in the switcher once its page is open, and keeps the
 * switcher at hand on pages where no channel is running.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { CallBar } from '@/components/av/CallBar';
import { useP2PContext } from '@/contexts/P2PContext';
import { useAuth } from '@/hooks/useAuth';
import { useBrainSyncRoom } from '@/lib/brain/brainSyncStore';
import { forgetAllChannels, stopGoing, useChannels, type Channel } from '@/lib/channels/channelStore';
import { hasOwnCall, startGameCall, startMeetingCall, useMeetingCallState } from '@/lib/meeting/meetingCall';
import { meetingRoomId, parseMeetingPath } from '@/lib/meeting/meetingRoom';
import { useLiveRoomBinding } from '@/lib/streaming/spectatedLiveRoomStore';
import { ChannelMenu } from './ChannelMenu';

function isAt(channel: Channel, pathname: string): boolean {
  if (channel.kind !== 'meeting') return pathname.replace(/\/$/, '') === channel.path;
  const here = parseMeetingPath(pathname);
  return !!here && meetingRoomId(here) === channel.id;
}

export function ChannelHost(): JSX.Element | null {
  const { goingTo } = useChannels();
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { getPeerId } = useP2PContext();
  const synced = useBrainSyncRoom() !== null;
  const inCall = useMeetingCallState() !== null;
  const onStage = useLiveRoomBinding().audio;

  // Another account on this device was never in these.
  const userId = user?.id;
  const seenUser = useRef(userId);
  useEffect(() => {
    if (seenUser.current && seenUser.current !== userId) forgetAllChannels();
    seenUser.current = userId;
  }, [userId]);

  // Not before its page is open: a page with a call of its own would end this one at once.
  const from = useRef(pathname);
  useLayoutEffect(() => {
    const left = from.current;
    from.current = pathname;
    if (!goingTo) return;
    if (!isAt(goingTo, pathname)) { if (left !== pathname) stopGoing(); return; }
    if (goingTo.kind === 'meeting') startMeetingCall(goingTo.address, false);
    else if (goingTo.kind === 'game') {
      const selfPeerId = getPeerId();
      if (selfPeerId) startGameCall({ roomId: goingTo.id, selfPeerId, character: goingTo.character, startWithMic: false });
      else stopGoing();
    } else stopGoing(); // The Brain and the universes join by themselves.
  }, [goingTo, pathname, getPeerId]);

  const { channels } = useChannels();
  if (!user || channels.length === 0 || synced || inCall || onStage || hasOwnCall(pathname)) return null;
  return <CallBar label="Channels"><ChannelMenu current={null} label="Channels" className="rounded-full px-2" /></CallBar>;
}

export default ChannelHost;
