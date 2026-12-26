# Reactions in chat

Every message in Brain Chat, project chats, live rooms, meetings and direct messages can take emoji reactions.

- Press the smiley beside a message and pick an emoji. On a computer it shows when you point at the message.
- Tap an emoji under a message to join in, or to take yours back. Point at it to see who gave it.
- One person can leave up to six different emoji on one message.
- People you muted or blocked don't count.
- Reactions make no sound and don't count as unread.

## Limits, stated plainly

- A release from before reactions shows each one as a short message with the emoji.
- Room chat isn't kept for good, and neither are its reactions. Those in direct messages stay with the conversation.
- A device keeps the newest 600 reactions of a room.

## How it works

A reaction is a chat line that names its message: `👍 [](swarm-reaction:on.<message id>)`, or `off` to take it back. So it travels, relays, syncs and is sealed like any line. `takeReaction` in the signaling bridge keeps it apart from the messages, so nothing that reads the chat log meets one. Read the format only with `readReaction`, and count only with `tallyReactions` (`src/lib/chat/reactions.ts`).
