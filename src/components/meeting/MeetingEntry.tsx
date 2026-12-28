import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2, Mic, MicOff, UserX, Wifi, WifiOff } from 'lucide-react';
import { TopNavigationBar } from '@/components/TopNavigationBar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useP2PContext } from '@/contexts/P2PContext';
import { useAuthReady } from '@/hooks/useAuthReady';
import { ensureGuestIdentity, isGuestUser, setGuestName } from '@/lib/preview/guestMode';
import { brainDisplayName } from '@/lib/preview/guestAccess';
import { getBrainInviteState, retryBrainInvite, subscribeBrainInvite } from '@/lib/p2p/brainInvite';
import { startMeetingCall, useMeetingCallState } from '@/lib/meeting/meetingCall';
import { clearMeetingStarted, wasMeetingJustStarted } from '@/lib/meeting/meetingStart';
import {
  isRemovedFromMeeting, rememberRemovedHere, startHosting, useMeetingModeration, wasRemovedHere,
} from '@/lib/meeting/meetingModeration';
import { MEETING_EXIT_PATH, MEETING_LOBBY_PATH, meetingTitle, type MeetingAddress } from '@/lib/meeting/meetingRoom';

/** A meeting link: the join screen first, then the room. */
export function MeetingEntry({ address, roomId }: { address: MeetingAddress; roomId: string }) {
  const navigate = useNavigate();
  const { user, isReady } = useAuthReady();
  const { getPeerId } = useP2PContext();
  const isHost = getPeerId() === address.hostPeerId;
  const joined = useMeetingCallState()?.roomId === roomId;
  // They were in it on this page, so the join screen says that they left.
  const [left, setLeft] = useState(false);
  useEffect(() => { if (joined) setLeft(true); }, [joined]);
  const [guestFailed, setGuestFailed] = useState(false);
  const title = meetingTitle(address.name);

  // A visitor without an account gets a guest identity right away, so their
  // node can call the host while they are still typing a name.
  const needsGuest = isReady && !user;
  const openAsGuest = useCallback(() => {
    setGuestFailed(false);
    ensureGuestIdentity().then((guest) => { if (!guest) setGuestFailed(true); }).catch(() => setGuestFailed(true));
  }, []);
  useEffect(() => { if (needsGuest) openAsGuest(); }, [needsGuest, openAsGuest]);

  // Whoever started the room goes straight in, once; after that coming back asks first.
  const justStarted = !!user && !joined && wasMeetingJustStarted(roomId);
  useLayoutEffect(() => {
    if (!justStarted) return;
    clearMeetingStarted();
    startMeetingCall(address, false);
  }, [justStarted, address]);

  // While the call runs, MeetingCallHost does this.
  useEffect(() => (isHost && !joined ? startHosting(roomId) : undefined), [isHost, joined, roomId]);

  // The host's list wins as soon as one arrives; until then, what this browser remembers.
  const list = useMeetingModeration(roomId);
  const selfPeerId = getPeerId();
  const removed = !isHost && (list.seq > 0
    ? !!selfPeerId && isRemovedFromMeeting(roomId, selfPeerId, user?.id)
    : wasRemovedHere(roomId));
  useEffect(() => {
    if (!isHost && list.seq > 0) rememberRemovedHere(roomId, removed);
  }, [isHost, list.seq, removed, roomId]);

  if (removed) {
    return (
      <Screen title={title}>
        <p role="alert" className="flex items-start gap-3 text-foreground/80">
          <UserX className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          The host removed you from this meeting, so you can't join it again.
        </p>
        <Button className="mt-6 w-full" variant="outline" onClick={() => navigate(MEETING_LOBBY_PATH)}>
          Start your own meeting
        </Button>
        <BackToApp />
      </Screen>
    );
  }

  if (guestFailed && !user) {
    return (
      <Screen title={title}>
        <p role="alert" className="text-foreground/80">Guest access could not be opened in this browser.</p>
        <Button className="mt-6 w-full" onClick={openAsGuest}>Try again</Button>
        <BackToApp />
      </Screen>
    );
  }

  if (!user) {
    return <Screen title={title}><Loader2 aria-label="Opening the meeting" className="h-6 w-6 animate-spin text-primary" /></Screen>;
  }

  // MeetingCallHost draws the room over this page.
  if (joined || justStarted) return null;

  return (
    <JoinScreen
      title={title}
      isHost={isHost}
      left={left}
      name={isGuestUser(user) ? null : brainDisplayName(user)}
      guestName={isGuestUser(user) ? user.guestName ?? '' : ''}
      onJoin={(name, mic) => {
        if (isGuestUser(user) && !setGuestName(user.id, name)) return false;
        startMeetingCall(address, mic);
        return true;
      }}
    />
  );
}

function Screen({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <TopNavigationBar />
      <main className="mx-auto flex min-h-[100dvh] w-full max-w-md flex-col justify-center px-5 pb-10 pt-28">
        <h1 className="mb-4 break-words text-3xl font-semibold text-foreground">{title}</h1>
        {children}
      </main>
    </div>
  );
}

/** Explore, as from the room. A visitor whose guest access failed has only the front page. */
function BackToApp() {
  const { user } = useAuthReady();
  return (
    <Button asChild variant="ghost" className="mt-3 w-full gap-2">
      <Link to={user ? MEETING_EXIT_PATH : '/'}><ArrowLeft className="h-4 w-4" /> Back to the app</Link>
    </Button>
  );
}

function JoinScreen({ title, isHost, left, name, guestName, onJoin }: {
  title: string;
  isHost: boolean;
  left: boolean;
  /** An account's own name; null for a guest, who types one. */
  name: string | null;
  guestName: string;
  onJoin: (name: string, mic: boolean) => boolean;
}) {
  const [typed, setTyped] = useState(guestName);
  const [failed, setFailed] = useState(false);
  const canJoin = name !== null || !!typed.trim();
  const join = (mic: boolean) => { if (canJoin) setFailed(!onJoin(typed, mic)); };

  return (
    <Screen title={title}>
      {left && <p role="status" className="mb-3 text-foreground/70">You left the meeting.</p>}
      {isHost ? <p className="text-foreground/70">You host this meeting.</p> : <HostStatus />}
      <form className="mt-6 space-y-5" onSubmit={(e) => { e.preventDefault(); join(false); }}>
        {name === null ? (
          <div className="space-y-2">
            <Label htmlFor="meeting-guest-name">Your name</Label>
            <Input
              id="meeting-guest-name"
              autoFocus
              autoComplete="name"
              maxLength={32}
              placeholder="How others will see you"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
        ) : (
          <p className="text-foreground/80">Joining as <span className="font-medium text-foreground">{name}</span></p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Button type="button" size="lg" className="gap-2" disabled={!canJoin} onClick={() => join(true)}>
            <Mic className="h-4 w-4" /> Join with mic
          </Button>
          <Button type="submit" size="lg" variant="outline" className="gap-2" disabled={!canJoin}>
            <MicOff className="h-4 w-4" /> Join without mic
          </Button>
        </div>
        {failed && <p role="alert" className="text-sm text-destructive">Your name could not be saved. Please try again.</p>}
        <p className="text-sm text-foreground/60">No camera needed. You can turn on your mic or camera once you're in.</p>
      </form>
      {left && <BackToApp />}
    </Screen>
  );
}

/** How the call to the host is going; the dialling itself is app-wide (BrainInviteConnection). */
export function HostStatus() {
  const { phase } = useSyncExternalStore(subscribeBrainInvite, getBrainInviteState);
  if (phase === 'connected' || phase === 'syncing') {
    return <p role="status" className="flex items-center gap-2 text-foreground/80"><Wifi className="h-4 w-4 text-primary" /> Connected to the host</p>;
  }
  if (phase === 'unavailable' || phase === 'invalid') {
    return (
      <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 text-foreground/80">
        <span className="flex items-center gap-2"><WifiOff className="h-4 w-4 text-destructive" /> The host can't be reached right now.</span>
        <Button type="button" size="sm" variant="outline" onClick={retryBrainInvite}>Try again</Button>
      </div>
    );
  }
  return <p role="status" className="flex items-center gap-2 text-foreground/80"><Loader2 className="h-4 w-4 animate-spin" /> Calling the host…</p>;
}
