# Site editor

Part of [Swarm Browser](swarm-browser.md), and it works on the ordinary website too. **Apps → Sites** opens `/sites`: the new tab's page inside the app, then your published sites and the copies this device keeps. The editor is at `/sites/edit`; `/sites/edit/<address>` opens one of your published sites.

- **Parts.** Write or paste HTML, CSS and JavaScript, up to 256 KB together. The HTML can be a whole pasted document.
- **Pages.** Add page gives a site up to 30 more pages, each with a title and a short address. All pages share the CSS and JavaScript. Link to one with `<a href="about">`, and back to the first with `<a href="/">`.
- **Files.** Add files takes pictures, sounds, short videos and fonts: 40 files, 1 MB each, 4 MB together. A picture over 200 KB is made smaller first. Copy code gives the HTML to paste, such as `<img src="media/flowers.webp">`. A page and the files it shows must come to less than about 2 MB as one document, or the editor says so.
- **Being found.** A title and a `<meta name="description" content="…">` tag help [search](peer-sites.md#search) find a page and say what it is.
- **Title only.** A `<title>` names the page but isn't shown on it. A page with nothing else shows its title as a heading, and the editor says what to add. A pasted page's own title fills the title box until you write another.
- **Live preview.** The preview runs in the same sandboxed frame visitors get, half a second after you stop typing. It shows script errors and says when the page asks for something from the internet, which a site can't have.
- **Page type.** A page is given out in full, or hosted from your device so that its rules stay with you: see [Hosted pages and Page Vaults](hosted-pages.md).
- **Drafts** save as you type and follow your account to your other devices, with their files. Other accounts in the browser don't see them, and a guest's drafts stay on this device. See [Your other devices](#your-other-devices).
- **Publishing** needs an account. A guest who makes one from the editor brings the open draft along.
- **Seeing it live.** Publishing happens in the tab you are in and opens nothing: no new tab on the web, no new window in Swarm Browser or SwarmOS. The message has an Open page button, which shows the real page in that same tab (the sandboxed screen on Android); Back returns to the editor and your saved draft. A view that already shows the page moves on to the new version by itself.
- **Address.** It follows the title until you write your own, and is fixed once published.
- **Another device.** A newer published version replaces a draft only if that draft has no unpublished changes; otherwise you choose.
- **HotBox Share** lets a coding bot edit the draft for a while: see [HotBox Shares](hotbox-shares.md).
- **Take down** keeps the page as a draft.

If a page's script never ends, it can hang the tab. The next time that draft opens, its preview starts paused.

## Your other devices

- **What follows.** The whole draft: its pages, address, page type and rules, and whether it has unpublished changes. A draft deleted on one device is deleted on all of them. An open editor shows a change as it comes in.
- **Files** go straight from one of your devices to the other, so both have to be open and connected to each other. Until then the draft is there and the file says "Not on this device".
- **Without meeting.** The drafts themselves also travel [sealed, through other peers](../USER_GUIDE.md): the last edited ones, up to about 1.5 million characters. If your account is too large for a parcel, they wait for a direct connection too.
- **Edits on two devices at once** are not mixed: the later one is what you have on both, and what you type wins over a change that arrives meanwhile. The page as it was last written on the losing device stays in its HotBox window under **Earlier versions**, though not the rules of a hosted page, nor a page that was deleted.
- **What stays.** HotBox Shares and earlier versions belong to the device they were made on.
- Two devices that each opened a published site before they met have a draft of it apiece. The editor lists an unchanged one only when there is no other.

## How it works

| Part | File |
| --- | --- |
| A site's parts, limits, addresses, and the page they make | `src/lib/sites/siteDocument.ts` |
| Files: their bytes, and making pictures smaller | `src/lib/sites/siteMedia.ts`, `src/lib/sites/siteUpload.ts` |
| Drafts on this device | `src/lib/sites/siteDrafts.ts`, `src/hooks/useSiteDrafts.ts` |
| Drafts and their files on your other devices | `src/lib/account/recordKinds.ts`, `src/lib/account/accountFiles.ts`, `takeFromDevice` in `src/lib/hotbox/hotboxStore.ts` |
| Editor and preview | `src/components/sites/editor/` |
| Opening the published page | `src/lib/sites/openLiveSite.ts` |
| Pages | `src/pages/Sites.tsx`, `src/pages/SiteEditor.tsx` |
