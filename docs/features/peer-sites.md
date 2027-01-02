# Peer sites

Members publish small self-contained sites that travel between peers, with no server.

## Addresses

`swarm://garden~a1b2c3d4e5f60718` is a short name and the author's id. The id is the hash
of the author's identity key, so a peer can check who may change a site from the address
alone. `swarm://garden` also works: it opens the only site known by that name, or the one
the reader opened before, and otherwise asks which. A page after the first adds its own short
name: `swarm://garden~a1b2c3d4e5f60718/about`. Two people who never met can choose the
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
| Files | Asked for the same way, one by one, each checked against the hash the page lists for it |
| Who has it | Each side says whose current pages it holds, on connecting and when that changes |
| Passing on | A peer passes a record on once it has the page, so an author can go offline |

## Pages and files

A site's text holds its first page, and may hold more pages and a list of files (name, type,
hash, size). All of it is covered by the one signed hash, and a site without them is written
exactly as before, so nothing changed for sites already published.

- All pages of a site travel together. Its files travel apart, and only to devices that keep
  the site: its author's, those that opened it and those that pinned it. A device that merely
  passes a site on holds no files, so a picture needs one of the others online.
- A site is shown as soon as its text is here. Missing files are fetched while it is read and
  **Show pictures** puts them in, so a page is never reloaded under its reader.
- Files are kept once by hash in a database of their own, and dropped when no site or draft
  on the device lists them.
- A device on an older release shows the first page, without its pictures, and passes the
  whole text on.

## Where a page is

Lists, the open site and the editor show how many connected peers have the newest page, or
"Saved copy" when only this device's copy can be read. The count comes from what peers say
unasked (`siteSpread`), so looking at a site tells nobody. It is their claim: good for showing
how widely a page is kept, never for deciding anything. Peers on an older release say nothing
and aren't counted. A browser's tabs share one peer ID, so only one is connected; it passes
the counts on to the others.

## Search

`/new-tab`, which the + button in Swarm Browser opens, is a slim page with the search, Create Page
and the ten newest sites this device knows. For somebody signed in or visiting as a guest it also
finds projects, creator tokens and posts on the device (`newTabSearch.ts`): only posts the home feed
would show, and never the text of a walled or sensitive one. Words typed there stay out of the
address, which a reload would send to the web host. Its corner shows the wifi with the number of
connected peers; a running call's bar floats right below it (`CallBar.tsx`).

The button under the search leads to the ordinary web (`src/lib/webAddress.ts`): DuckDuckGo with the
words in the box, or its front page. A web address typed in the box, such as `duckduckgo.com`, opens
with Enter. Both open outside SWARM: in Swarm Browser in a tab kept apart from
the account ([swarm-browser.md](swarm-browser.md#websites)), on the website in another tab. DuckDuckGo gets the words only when the button is pressed.

`/sites`, opened from Apps, shows the same page (`SearchHome`) under the app's own menu, with the same title and
search, then your sites and those this device pins, keeps and blocks. `/sites?q=<words>` is a search, and so are words typed in the
browser's address bar that aren't an address.

Every peer passes on the sites it knows, so a search reads the copies already on the
device: a search here sends nothing typed to anyone, and it works offline. A site is matched on its
title, address and author, and on what its page says about itself: its `description`,
`keywords`, `og:` and `twitter:` tags and its headings. A page without a description is
known by its first words. A site whose page isn't here is matched on its title, address and author.

The app's learning engine shapes the list, which shows the ten best:

- Words it has learned belong together count as a weaker match, so `ocean` can find a page about tides.
- Among sites that match about equally, the smoothest comes first: the one whose words
  would add the least curvature to the engine's field. This is the rule Infinity picks
  replies by. It says nothing about how true or good a page is, so it counts for a fifth
  of the score and never lets a page in that the words didn't match.

The engine is only read. Neither searches nor members' pages teach it.

## Pinning

**Pin** in a site's menu asks this device to keep a site and give it to whoever asks, so it
stays available while its author is away. A pinned page is fetched if it isn't here, follows
the author's new versions and is never cleared to save room. SWARM asks the browser not to
clear its storage either. Anything still missing is asked for again every ten minutes.

- A device shares only while SWARM is open. In Swarm Browser on a computer, **Keep sharing
  files and sites when closed** in the menu keeps it running after the last window is closed
  ([swarm-browser.md](swarm-browser.md#sharing-with-the-window-closed)).
- An author can still take a pinned site down. The pin waits, and counts again if they put it back.
- The author isn't told. Pins belong to the account: the member's other devices pin the same sites and
  fetch them from peers themselves. A device keeps a page for as long as any account in it has it pinned.

## Blocking

**Block this site** and **Block all sites by** an author, in the same menu, make this device
delete what it holds of them and refuse whatever peers send. So they are not shown, found,
kept or passed on. An author is known by the id in the address, which can't be changed or
copied. The list stays on the device, under **Blocked** on `/sites`, where a block can be
lifted; the sites then come back from peers that have them. Other devices are not affected.

## Related pages

An open site has a Related menu with up to five sites most like it, two per author at
most. They are found the way a search is, from the site's few most telling words, what the
learning engine relates to them and smoothness. Words that a quarter of the sites use link
nothing. Nothing is fed to the engine.

`siteSynapse.ts` fetches the likeliest pages ahead: those related to the open site, and the
best matches of a search. The ordinary sync fetches most pages anyway, so this brings the
likely ones forward and brings back pages let go of to save room.

- At most four likely pages a round, 2 MB a round and 16 MB until the app is reloaded, all
  within the 40 MB for pages nobody here opened.
- It waits while a call is live, the tab is hidden, or the member saves data, and stops
  between two pairs of pages when a call begins.
- No visit or search is stored or sent. A peer does see which pages are asked for, so whoever is
  asked for a likely page is asked for an unrelated one too (`fetchTogether`), in either
  order and after a random wait. Without an unrelated one it isn't asked for. This hides interest; it can't make it
  impossible to guess. Opening a site that isn't here asks peers for it by address, as before.

## Links between sites

A page links to another with `<a href="swarm://garden~a1b2c3d4e5f60718">`. A click asks the
member first, outside the page: `SiteLinkPrompt` in the app, a dialog in `SiteActivity` on
Android. A page's scripts can claim a click but can't answer the question. The app also
ignores claims made while the member isn't clicking (web only), keeps Open off for a
moment, and stops asking after three refusals. Other links do nothing.

A link to another page of the same site (`about`, `/`) is asked about once: a yes lets links turn
that site's pages until it is closed. Android asks each time. The page list in the bar never
asks, because the page can't reach it. The page that is
opened is not told where its visitor came from.

## What stays on the device

Your own sites, sites you opened and sites you pinned stay and can be read offline. Pages held only to pass
on share 40 MB, oldest out first. A device knows at most 2,000 live sites, 20 per
author, and 4,000 removals, which new sites never push out. When a newer version is known but nobody online has it, the older page is shown and
marked as a saved copy.

## Limits

- The Brain, where members land by default, has no search on screen. `/new-tab` and `/sites` do.
- A site has at most 31 pages and 256 KB of text, and 40 files of 1 MB, 4 MB together.
- A site can be opened only while someone who has it is online, or if you have it already.
- Publishing needs an account with an unlocked wallet. Guests can visit.
- Closing an account takes its sites down. Merging an account does too: publish them again
  from the account you kept.

## Parts

| Part | File |
| --- | --- |
| Record, signature, address | `src/lib/sites/siteRecord.ts` |
| Storage, publish, remove | `src/lib/sites/siteStore.ts` |
| Peer sync, `loadSite` | `src/lib/sites/siteSync.ts` |
| Pages, files and their limits | `src/lib/sites/siteDocument.ts`, `src/lib/sites/siteMedia.ts` |
| Pins | `pinSite`, `unpinSite`, `takePin` (from the member's other device) in `src/lib/sites/siteStore.ts` |
| Blocks | `src/lib/sites/siteBlocks.ts` |
| Search | `src/lib/sites/siteSearch.ts`, `src/components/sites/SiteSearch.tsx`, `src/pages/NewTab.tsx`, `src/lib/newTabSearch.ts` |
| Where a page is | `src/components/sites/SiteStatus.tsx` |
| Related pages, fetching ahead | `src/components/sites/RelatedSites.tsx`, `src/lib/sites/siteSynapse.ts` |
| Links between sites | `src/lib/sites/siteLinks.ts`, `src/components/sites/SiteLinkPrompt.tsx` |
| Page at `/sites/:address` | `src/pages/SiteView.tsx` |
