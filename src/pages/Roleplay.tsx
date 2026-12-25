import { useCallback, useEffect, useState, type ComponentProps } from 'react';
import { Loader2 } from 'lucide-react';
import { CharacterSetup } from '@/components/roleplay/CharacterSetup';
import { RoleplayGame } from '@/components/roleplay/RoleplayGame';
import { Button } from '@/components/ui/button';
import { useP2PContext } from '@/contexts/P2PContext';
import { useAdventureVault } from '@/hooks/useAdventureVault';
import { useDmSeat } from '@/hooks/useDmSeat';
import type { UserMeta } from '@/lib/auth';
import { useAuthReady } from '@/hooks/useAuthReady';
import { ensureGuestIdentity, isGuestUser, setGuestName } from '@/lib/preview/guestMode';
import { readCharacter, type Character } from '@/lib/roleplay/character';
import { loadSaved, save } from '@/lib/roleplay/sessionSave';

/** `/roleplay`: make a character, then join the one shared game. */
export default function Roleplay() {
  const { user, isReady } = useAuthReady();
  const { getPeerId } = useP2PContext();
  const [entered, setEntered] = useState<{ character: Character; mic: boolean; peerId: string } | null>(null);
  const [guestFailed, setGuestFailed] = useState(false);

  const needsGuest = isReady && !user;
  const openAsGuest = useCallback(() => {
    setGuestFailed(false);
    ensureGuestIdentity().then((guest) => { if (!guest) setGuestFailed(true); }).catch(() => setGuestFailed(true));
  }, []);
  useEffect(() => { if (needsGuest) openAsGuest(); }, [needsGuest, openAsGuest]);

  if (!user) {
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

  if (entered) {
    return (
      <RoleplayGame
        user={user}
        selfPeerId={entered.peerId}
        character={entered.character}
        startWithMic={entered.mic}
        onLeave={() => setEntered(null)}
      />
    );
  }

  const guest = isGuestUser(user);
  return (
    <Setup
      key={user.id}
      user={user}
      saved={readCharacter(loadSaved('character', user.id))}
      suggestedName={guest ? user.guestName ?? '' : user.username}
      accountName={guest ? null : user.username}
      onEnter={(character, mic) => {
        const peerId = getPeerId();
        if (!peerId || (guest && !setGuestName(user.id, character.name))) return false;
        save('character', user.id, character);
        setEntered({ character, mic, peerId });
        return true;
      }}
    />
  );
}

function Setup({ user, ...form }: { user: UserMeta } & Omit<ComponentProps<typeof CharacterSetup>, 'seatedDm' | 'vault' | 'userId'>) {
  return <CharacterSetup {...form} seatedDm={useDmSeat()} vault={useAdventureVault(user)} userId={user.id} />;
}
