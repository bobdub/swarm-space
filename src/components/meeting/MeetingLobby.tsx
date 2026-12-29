import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, Video } from 'lucide-react';
import { TopNavigationBar } from '@/components/TopNavigationBar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useP2PContext } from '@/contexts/P2PContext';
import { useAuthReady } from '@/hooks/useAuthReady';
import { ensureGuestIdentity, isGuestUser, setGuestName } from '@/lib/preview/guestMode';
import { getCurrentUser } from '@/lib/auth';
import { meetingNameToSlug, meetingPath, meetingRoomId, meetingTitle } from '@/lib/meeting/meetingRoom';
import { markMeetingStarted } from '@/lib/meeting/meetingStart';
import { Direct, useMeetingDirect } from './MeetingDirect';

const NOBODY: readonly string[] = [];

/** A member's direct messages, at hand before the meeting exists. */
function SetupMessages({ userId }: { userId: string }) {
  const direct = useMeetingDirect(userId, NOBODY);
  if (!direct.messenger) return null;
  return (
    <section aria-labelledby="meeting-setup-messages" className="mt-10">
      <h2 id="meeting-setup-messages" className="text-base font-semibold text-foreground">
        Direct messages{direct.unread > 0 && <span className="ml-2 rounded-full bg-primary px-1.5 text-xs text-primary-foreground">{direct.unread}</span>}
      </h2>
      <p className="mt-1 text-sm text-foreground/60">Write to somebody you are connected to before you start. Once the meeting is open, Invite sends them its link.</p>
      <div className="mt-3 h-80 overflow-hidden rounded-lg border border-border"><Direct direct={direct} /></div>
    </section>
  );
}

export function MeetingLobby({ initialName = '', brokenLink = false }: { initialName?: string; brokenLink?: boolean }) {
  const navigate = useNavigate();
  const { user, isReady } = useAuthReady();
  const { getPeerId } = useP2PContext();
  const [roomName, setRoomName] = useState(() => (initialName ? meetingTitle(meetingNameToSlug(initialName)) : ''));
  const [typedName, setTypedName] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const asGuest = isReady && (!user || isGuestUser(user));
  const guestName = typedName ?? (isGuestUser(user) ? user.guestName ?? '' : '');
  const slug = meetingNameToSlug(roomName);
  const ready = isReady && !!slug && (!asGuest || !!guestName.trim());

  const start = async () => {
    if (!ready || starting) return;
    setStarting(true);
    setError('');
    try {
      if (asGuest) {
        await ensureGuestIdentity();
        const me = getCurrentUser();
        if (!me) throw new Error('no identity');
        if (isGuestUser(me)) setGuestName(me.id, guestName);
      }
      const hostPeerId = getPeerId();
      if (!hostPeerId) throw new Error('no peer id');
      const address = { name: slug, hostPeerId };
      markMeetingStarted(meetingRoomId(address));
      navigate(meetingPath(address));
    } catch (err) {
      console.warn('[Meeting] could not start', err);
      setError('The meeting could not be started. Please try again.');
      setStarting(false);
    }
  };

  return (
    <div className="min-h-screen">
      <TopNavigationBar />
      <main className="mx-auto flex min-h-[100dvh] w-full max-w-md flex-col justify-center px-5 pb-10 pt-28">
        <h1 className="text-3xl font-semibold text-foreground">Start a meeting</h1>
        <p className="mt-2 text-foreground/70">
          Name a room and share its link. People join from their browser, with or without an account.
        </p>
        {brokenLink && (
          <p role="alert" className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
            That meeting link is incomplete. Ask the host to send it again, or start a meeting of your own.
          </p>
        )}
        <form className="mt-8 space-y-5" onSubmit={(e) => { e.preventDefault(); void start(); }}>
          <div className="space-y-2">
            <Label htmlFor="meeting-room-name">Room name</Label>
            <Input
              id="meeting-room-name"
              autoFocus
              autoComplete="off"
              maxLength={60}
              placeholder="Team sync"
              value={roomName}
              onChange={(e) => setRoomName(e.target.value)}
            />
          </div>
          {asGuest && (
            <div className="space-y-2">
              <Label htmlFor="meeting-host-name">Your name</Label>
              <Input
                id="meeting-host-name"
                autoComplete="name"
                maxLength={32}
                placeholder="How others will see you"
                value={guestName}
                onChange={(e) => setTypedName(e.target.value)}
              />
            </div>
          )}
          <Button type="submit" size="lg" className="w-full gap-2" disabled={!ready || starting}>
            {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />}
            Start meeting
          </Button>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <p className="text-sm text-foreground/60">
            Your microphone and camera stay off until you turn them on. Anyone with the link can join.
          </p>
        </form>
        {user && !asGuest && <SetupMessages userId={user.id} />}
      </main>
    </div>
  );
}
