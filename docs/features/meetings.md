# Meetings

A classic meeting room next to the Brain: video, screen sharing and chat, with no 3D.

## Using it

- **Start:** open `/meetings` (Apps → Create a Meeting Room in the menu), name a room and press Start meeting. Copy invite link gives `/meetings/<room name>/<host peer id>`. Older `/chat/…` links open the same rooms.
- **Join:** the link opens for anyone, signed in or not. It calls the host at once and shows a name field with Join with mic and Join without mic. A guest gets the app's ordinary guest identity.
- **In the room:** Mic, Video and Share each ask the browser for permission only when pressed. A shared screen fills the stage with the sharer's camera in its bottom-right corner. The X on someone else's screen (on other pages, in the window's top bar) closes it for you alone; the screen button on their tile, or the gold one in the small bar, opens it again. Their next share opens by itself. The eye on someone else's camera hides it for you alone, and shows it again; you still hear them, and it stays hidden when they turn the camera off and on, until you reload the page. While it is hidden their app stops sending it to you, which saves data on both sides; an older version of the app keeps sending.
- **Other pages:** the call goes on wherever you go in the app, and in every tab of Swarm Browser. A small bar at the top right, under the wifi, has the way back, your mic, camera and screen share, and Leave. In the room, the arrow beside the title goes back to the app. Entering the Brain, a Roleplay game or a live room ends the meeting, because a person is only ever in one call. So does a reload.
- **Host:** in People, Mute closes someone's microphone for everyone until the host presses Let speak. With "People I mute can unmute themselves" on, a mute is only a request. Remove ends their call and keeps them out of this room until the host presses Let back in.

## How it works

| Part | File |
| --- | --- |
| Names, links, room ids | `src/lib/meeting/meetingRoom.ts` |
| Host's mute and removal list | `src/lib/meeting/meetingModeration.ts` |
| The running call, on every page | `src/lib/meeting/meetingCall.ts`, `MeetingCallHost.tsx` |
| Joining, devices, people | `src/hooks/useMeetingCall.ts` |
| Screens | `src/components/meeting/` |

The room is an ordinary call room (`meeting:<host peer id>:<name>`), so calls, recovery, chat and sound are the shared ones. Dialling the host is the shared invite coordinator (`brainInvite.ts`).

The host's device makes a signing key for the room and signs the whole list on each change, on each arrival and every 15 seconds. Others accept the first key only from a direct link to the peer named in the address, then only newer lists by the same key. The list, the key and removals are kept on the host's device, so they survive a reload.

A mute is applied twice: the muted device closes its own microphone (`setHostMuteLock`), and every other device silences that person (`PersistentAudioLayer`). Lifting a mute never opens a microphone by itself. A removal is by peer id and account id; the signaling bridge then drops whatever that person sends to the room and stops sending the room to them.

## Limits

- Anyone with the link can join. There is no waiting room or password.
- A removed person who clears their browser data, or uses another device under a new name, cannot be recognised.
- The host must be online for a newcomer to get in. People already inside stay connected without the host.
- Every person sends video to every other, so large meetings depend on each person's upload speed.
- Phones generally cannot share their screen; the browser decides. The small bar leaves the button out there.
