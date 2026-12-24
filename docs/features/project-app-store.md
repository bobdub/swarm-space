# Project App Store

Inside a project's Brain the builder panel has an **App Store** tab for sites
and creations made elsewhere. The Main Brain has none.

## Apps

An app has a name, a web address (https only), an optional line about it, and
one of two ways to open:

- **Link** opens a new browser tab.
- **Embed** opens in the panel, as the Lab canvas does, with Back, New tab and
  Fullscreen. Nothing loads until it is opened. Some sites refuse to be shown
  inside another page; the browser does not say so to us, so **New tab** is
  always there.

Embeds run sandboxed. They cannot move the Swarm Space tab and get no camera or
microphone. A page on Swarm Space's own origin (for example another project on
the same GitHub Pages host) gets an origin of its own, so it cannot read this
app's storage or keys; it also cannot keep its own. An embed is also held to its
own site (`appFrameDocument`): a redirect to any other site, ours included, is
blocked, so an address that forwards elsewhere should be added as a link or by
its final address.

## Who may add

The owner always may. **Who can add** lists the project's members with a switch
each, which the owner can turn on or off at any time. People with permission
add apps, and edit or remove their own. The owner can remove any app. Taking
permission away, or someone leaving or being removed from the project (the
owner's device ends their permission when it sees them gone), leaves their apps listed
until the owner removes them.

## Records

Both kinds are signed with the identity key and kept in
`brain-project-apps-v1` (`src/lib/remix/projectAppsStore.ts`):

- **Access**, signed by the owner: `editors`, and `kept`, the signatures of apps
  that stay though their author has no permission. Newest wins.
- **App**, signed by its author, or by the owner for a removal. It counts only
  if its author is the owner or an editor, or its signature is in `kept`. A
  removal is final.

Who the owner is comes from the device's own copy of the project. Peers refuse
anything that does not verify, so changing one's own copy of the app gives no
permission on anyone else's device.

`projectAppsBridge.ts` carries them: over the mesh for a public project, and
only to proven members for a private one. A device keeps records for projects
it is on, or whose App Store it has open, and asks peers again every 20 seconds
while the tab is on screen. A project lists at most 60 apps.
