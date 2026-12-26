# Staying signed in

An account lives in the browser that made it. This page says how the app finds it again, and what it does when it can't be sure.

## Where a session is kept

| What | Where | Purpose |
| --- | --- | --- |
| `me` | localStorage | Quick entry, read at once on load |
| `users`, `meta:lastActiveUserId` | the chain's database | Durable record, used when the quick entry is lost |
| `session-signed-out` | localStorage | The person signed out on purpose |
| `session-guest-chosen` | localStorage | The person was offered their accounts and chose to be a guest |

All of them are named with `networkScoped`, so each chain has its own. Only `activateSession` and `logoutUser` in `src/lib/auth.ts` write them, plus guest mode for a guest's own entry. On load, `reinforceSession` puts back a durable record or marker that has gone missing.

## What happens on load

1. A member in the quick entry is signed in.
2. Somebody who signed out on purpose stays signed out.
3. Otherwise the database is asked. One account, or the last active one, is signed in again, even if a guest entry stands in its place.
4. Several accounts and no marker: `AccountChoiceDialog` asks which one. The session store holds them in `choices`.
5. Storage that can't be read is "not known yet", never "signed out".

`ensureGuestIdentity` waits for all of this (`guestMayEnter`), so no page can make a guest over a member by asking early.

## Previews and other deployments

Only the official addresses run the SWARM chain. Any other address runs Dev-Space or its own chain, with its own empty database. The chains stay apart: coins, blocks and Credits are never shared.

An account made at the same address before the chains were separated is still in the original database. `src/lib/session/accountRecords.ts` reads it there, without creating, upgrading or changing anything, and the app offers to continue with it. Continuing copies the account and its encrypted key. The unlocked key is not copied, so the wallet asks for the password once. After that the two copies are independent: a password changed on one chain stays unchanged on the other.

A browser keeps storage per address. An account made at `swarm-space.lovable.app` can't be seen from a preview address at all, so there the sign-in page points to the Recovery Link.
