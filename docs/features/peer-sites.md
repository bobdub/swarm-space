# Peer sites

Members publish small self-contained sites that travel between peers, with no server.

## Addresses

`swarm://garden~a1b2c3d4e5f60718` is a short name and the author's id. The id is the hash
of the author's identity key, so a peer can check who may change a site from the address
alone. `swarm://garden` also works: it opens the only site known by that name, or the one
the reader opened before, and otherwise asks which. Two people who never met can choose the
same name, so the full address is the one to share.

## What is signed

Each version has a small record: name, author, title, version, size and the SHA-256 of the
page. The author's identity key signs it with the time. The latest signature wins; a record
signed by anyone else, older than the one held, or dated more than five minutes ahead is
refused. Taking a site down is a signed record too, which stays so that an old copy can't
bring the site back.

## How it travels

| Step | What happens |
| --- | --- |
| Publish or remove | The record goes to every connected peer at once |
| New connection | Each side says which versions it holds and is sent what it lacks |
| Page | Asked for in 24 KB parts, from any peer that has it, and checked against the record |
| Passing on | A peer passes a record on once it has the page, so an author can go offline |

## What stays on the device

Your own sites and sites you opened stay and can be read offline. Pages held only to pass
on share 40 MB, oldest out first. A device knows at most 2,000 live sites, 20 per
author, and 4,000 removals, which new sites never push out. When a newer version is known but nobody online has it, the older page is shown and
marked as a saved copy.

## Limits

- A site can be opened only while someone who has it is online, or if you have it already.
- Publishing needs an account with an unlocked wallet. Guests can visit.
- Closing an account takes its sites down. Merging an account does too: publish them again
  from the account you kept.
- Blocking sites or authors is not built yet.

## Parts

| Part | File |
| --- | --- |
| Record, signature, address | `src/lib/sites/siteRecord.ts` |
| Storage, publish, remove | `src/lib/sites/siteStore.ts` |
| Peer sync, `loadSite` | `src/lib/sites/siteSync.ts` |
| Page at `/sites/:address` | `src/pages/SiteView.tsx` |
