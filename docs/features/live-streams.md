# Live streams in the feed

A public live room is a `stream` post. This is what each person sees.

## Before watching

The post shows the stream's name, its description and **Watch the stream**. Drawing the post connects nothing: no WebRTC, and nobody loses a Brain sync by scrolling past. The viewer count here is the one the streamer's device sends with its heartbeat, every 15 seconds.

## Watching

- Watch connects receive-only, without asking for a microphone. One stream at a time; it takes over from a Brain sync, and is refused while in a meeting, a game or on stage in another stream.
- It lasts until Stop watching, the post leaving the page, or the stream ending. **Open chat** moves it to the floating window, which follows from page to page. The video then plays there only.
- A shared screen takes the main place with the sharer's camera in its corner (`AvStage`, as in meetings). Without one, the cameras fill the stage. Watchers are counted, not drawn.
- **Normal** and **Brain** are two views of the same room, chosen by each viewer for themselves. A watcher's Brain has no microphone, camera or screen share.

## The viewer count

Everyone linked to the call over WebRTC except the streamer, guests included. The streamer's device counts its own links; for a viewer, the link to the streamer stands for themselves.

## Going on stage

**Join the Fun** shows once the viewer is linked and the streamer allows guests (a switch when starting the room, on by default). It goes through the pre-join screen and opens the live window with microphone and camera; "Join muted" and "Join as viewer" come in without a microphone. Only the host has **Share screen**.

Allow guests is a rule the app follows, not a lock: a changed app could still send sound or video into the room.

## A Roleplay game

A stream whose room has `game: 'roleplay'` has a post, a chat and an end like any other, but no call of its own. The room's `gameRoom` names the table; without one it is the first. Watch joins that game's call (`callRoomOf`), marked `watching` in room presence, so players don't see the viewer at the table and the count leaves players out. The viewer's device draws the board from the game's own messages (`GameStage`), so nothing is filmed and a phone can stream. There is no Brain view and no stage: **Play too** opens the Roleplay page with that game picked. The streamer is already in that call as a player, so their own stream never binds one (`bindToStream`).

## In the code

- `src/lib/streaming/spectatedLiveRoomStore.ts`: who is watching what, and the microphone chosen on the way in.
- `src/components/streaming/useLiveStage.ts`: people on stage, count and role. On stage means *this device* joined (`activeRoom`), never the room's list of accounts.
- `src/lib/streaming/liveRoom.ts`: guest rule, host check (by account, not mesh peer id) and the post's signed words.
