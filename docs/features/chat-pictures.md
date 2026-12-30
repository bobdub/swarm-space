# Pictures in chat

Every chat takes pictures: Brain Chat, project chats, live rooms, meetings and direct messages.

## Using it

- Tap the picture button beside the message box, paste a picture, or drop one on the chat. Up to four go with one message, with or without words.
- PNG, JPEG, WebP and GIF. Big pictures are made smaller before they are sent (longest side 1600 pixels at most). A GIF goes as it is, up to 1 MB.
- What a camera wrote into a photo, such as where it was taken, is left out.
- Tap a picture in the chat to see it large and to save it.
- Mute or Block hides a person's pictures together with their messages.

## A pause between picture posts

In Brain Chat, which anybody connected can write in, one person waits 30 seconds after a message with pictures before the next one. There is no limit on how many they post in all. During the wait the message box keeps the pictures and says how long is left; words still go. Project chats, live rooms, meetings and direct messages have no such wait.

Each device also applies the wait to what it receives, so an older or changed release can't get round it: pictures that came too soon fold into one row, "Pat posted 8 more pictures in a short time", with a button to show them, and aren't fetched until then. The person's name there opens Mute and Block. The wait goes by device, so somebody who comes back as a new device isn't held to the old one's, and a device on an older release shows everything.

## Limits, stated plainly

- A picture comes from a device that has it. When everybody who has it is offline, the chat says "Waiting for someone who has it" and shows it once one is back.
- Pictures need a direct link. A peer reached only over the relay gets the words, and the picture when a direct link opens or somebody else in the room has it.
- Each device keeps up to 200 MB of chat pictures. The oldest go first; those in direct messages and saved chats go last.
- Anybody who can read a message can open its pictures and save them. A picture that was seen can't be taken back.
- Older releases show the word "Picture".
- Infinity never learns from a message with a picture.

## How it works

The line carries, for each picture, the hash of its sealed bytes and the key that opens them (`swarm-picture:<hash>.<key>.<type>.<width>x<height>`, as a Markdown picture). Every picture has a key of its own (AES-256-GCM). The bytes travel separately on the `chat-picture` channel: `who` has this hash, `has`, `get`, `picture`. A peer that hands a picture over can't open it unless it can read the line, so any peer may help. For a direct message only the other person's device is asked.

| Part | File |
| --- | --- |
| How a line names its pictures | `src/lib/chat/pictures/pictureLine.ts` |
| Making a picture ready, sealing and opening | `src/lib/chat/pictures/pictureSeal.ts` |
| What this device holds | `src/lib/chat/pictures/pictureStore.ts` |
| Fetching and handing over | `src/lib/chat/pictures/pictureExchange.ts` |
| The pause in Brain Chat | `src/lib/chat/pictures/picturePace.ts` |
| Pictures picked and not sent yet | `src/lib/chat/pictures/pictureDraft.ts` |
| Button, paste, drop and tray | `src/components/chat/PictureComposer.tsx` |
| Pictures in the log | `src/components/chat/ChatPictures.tsx` |
