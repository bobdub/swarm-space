# Staying signed in

An account lives in the browser that made it. This page says how the app finds it again, and what it does when it can't be sure.

## Where a session is kept

| What | Where | Purpose |
| --- | --- | --- |
| `me` | localStorage | Quick entry, read at once on load |
| `users`, `meta:lastActiveUserId` | the chain's database | Durable record, used when the quick entry is lost |
| `session-signed-out` | localStorage | The person signed out on purpose |
| `session-guest-chosen` | localStorage | The person was offered an account of the original chain and chose to be a guest on this one |

All of them are named with `networkScoped`, so each chain has its own. Only `activateSession` and `logoutUser` in `src/lib/auth.ts` write them, plus guest mode for a guest's own entry. On load, `reinforceSession` puts back a durable record or marker that has gone missing.

## What happens on load

1. A member in the quick entry is signed in.
2. Somebody who signed out on purpose stays signed out.
3. Otherwise the database is asked. One account, or the last active one, is signed in again, even if a guest entry stands in its place.
4. Several accounts and no marker: `AccountChoiceDialog` asks which one. The session store holds them in `choices`.
5. Storage that can't be read is "not known yet", never "signed out" and never a guest. The app keeps trying.

While the answer isn't known, no screen may look signed out or like a guest: show `RestoringSession`, or say that the account is opening. `useAuth().isLoading` and the session status `unknown` mean exactly that. The restore starts in `main.tsx` before the first render, so a member with a quick entry is known on the first frame.

localStorage has a small limit. When it is full, `writeSessionEntry` drops the spare copy of the chain snapshot so the quick entry still fits. Without the entry every load would have to wait for the database.

## Guests

A guest and a real account never share a chain's storage. An account that a merge retired doesn't count as real.

- Whenever a real account is found (load, restore, sign-in, sign-up), `discardGuest` removes the guest entry, tab flag, keys and saved choice.
- `ensureGuestIdentity` waits for the steps above and then for the database (`guestMayEnter`). With an account there, signed out or not, no guest is made: the dialog asks the person to continue with it. "Not now" leaves them signed out.
- A guest written over a signed-in member, by a `user-login` event or another tab, is thrown out and the member's entry put back (`keptMember`). A sign-out or an account deletion in another tab is still respected.

## Previews and other deployments

Only the official addresses run the SWARM chain. Any other address runs Dev-Space or its own chain, with its own empty database. The chains stay apart: coins, blocks and Credits are never shared.

An account made at the same address before the chains were separated is still in the original database. `src/lib/session/accountRecords.ts` reads it there, without creating, upgrading or changing anything, and the app offers to continue with it. Continuing copies the account and its encrypted key. The unlocked key is not copied, so the wallet asks for the password once. After that the two copies are independent: a password changed on one chain stays unchanged on the other.

A browser keeps storage per address. An account made at `swarm-space.lovable.app` can't be seen from a preview address at all, so there the sign-in page points to the Recovery Link.
