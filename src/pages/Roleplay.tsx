import { useCallback, useEffect, useState, type ComponentProps } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { CharacterSetup } from '@/components/roleplay/CharacterSetup';
import { Button } from '@/components/ui/button';
import { useP2PContext } from '@/contexts/P2PContext';
import { useAdventureVault } from '@/hooks/useAdventureVault';
import { useOpenTables } from '@/hooks/useOpenTables';
import type { UserMeta } from '@/lib/auth';
import { useAuthReady } from '@/hooks/useAuthReady';
import { ensureGuestIdentity, isGuestUser, setGuestName } from '@/lib/preview/guestMode';
import { startGameCall, useMeetingCallState } from '@/lib/meeting/meetingCall';
import { readCharacter, type Character } from '@/lib/roleplay/character';
import { newRoleplayRoom, ROLEPLAY_ROOM_ID, roomOfTable } from '@/lib/roleplay/roleplayPath';
import { loadSaved, save } from '@/lib/roleplay/sessionSave';

/** `/roleplay`: make a character, then join a game that is going on or start one. */
export default function Roleplay() {
  const { user, isReady } = useAuthReady();
  const { getPeerId } = useP2PContext();
  // MeetingCallHost draws the running game over this page.
  const playing = useMeetingCallState()?.kind === 'game';
  const [guestFailed, setGuestFailed] = useState(false);
  const [params] = useSearchParams();
  const { hash } = useLocation();
  // A link names its table. One that only names who shared it is from the first table.
  const table = params.get('table');
  const linked = table ? roomOfTable(table) : hash.length > 1 ? ROLEPLAY_ROOM_ID : null;

  const needsGuest = isReady && !user;
  const openAsGuest = useCallback(() => {
    setGuestFailed(false);
    ensureGuestIdentity().then((guest) => { if (!guest) setGuestFailed(true); }).catch(() => setGuestFailed(true));
  }, []);
  useEffect(() => { if (needsGuest) openAsGuest(); }, [needsGuest, openAsGuest]);

  if (!user || playing) {
    return (
      <main className="flex min-h-[80dvh] flex-col items-center justify-center gap-4 px-5">
        {guestFailed ? (
          <>
            <p role="alert">Guest access could not be opened in this browser.</p>
            <Button onClick={openAsGuest}>Try again</Button>
          </>
        ) : <Loader2 aria-label="Opening the game" className="h-6 w-6 animate-spin text-primary" />}
      </main>
    );
  }

  const guest = isGuestUser(user);
  return (
    <Setup
      key={user.id}
      user={user}
      linked={linked}
      saved={readCharacter(loadSaved('character', user.id))}
      suggestedName={guest ? user.guestName ?? '' : user.username}
      accountName={guest ? null : user.username}
      onEnter={(character, mic, roomId) => {
        const selfPeerId = getPeerId();
        if (!selfPeerId || (guest && !setGuestName(user.id, character.name))) return false;
        save('character', user.id, character);
        startGameCall({ roomId, selfPeerId, character, startWithMic: mic });
        return true;
      }}
    />
  );
}

type Form = Omit<ComponentProps<typeof CharacterSetup>, 'seatedDm' | 'vault' | 'userId' | 'tables' | 'roomId' | 'onPickRoom' | 'onEnter'>;

function Setup({ user, onEnter, ...form }: Form & { user: UserMeta; onEnter: (character: Character, mic: boolean, roomId: string) => boolean }) {
  const tables = useOpenTables();
  const vault = useAdventureVault(user);
  /** Null is a new game. */
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const stands = picked === null || picked === form.linked || tables.some((t) => t.roomId === picked);
  // Until they choose: the game they were sent a link to, else the first one going, else a new one.
  const roomId = picked !== undefined && stands ? picked : form.linked ?? tables[0]?.roomId ?? null;
  // A game started on purpose gets a room of its own. Someone who heard of no game goes to the first table, where two who set out at once still meet.
  const newRoom = () => (picked === null ? newRoleplayRoom() : ROLEPLAY_ROOM_ID);
  return (
    <CharacterSetup
      {...form}
      tables={tables}
      roomId={roomId}
      onPickRoom={setPicked}
      seatedDm={tables.find((t) => t.roomId === roomId)?.dm ?? null}
      vault={vault}
      userId={user.id}
      onEnter={(character, mic) => onEnter(character, mic, roomId ?? newRoom())}
    />
  );
}
