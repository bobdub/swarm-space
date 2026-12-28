import { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { remarkAppLinks } from '@/lib/routing/remarkAppLinks';
import { Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { SwarmLink } from '@/components/routing/SwarmLink';
import { ChatPictures } from '@/components/chat/ChatPictures';
import { AddPictureButton, PictureTray, usePictureComposer } from '@/components/chat/PictureComposer';
import { CHAT_MESSAGE_MAX_LENGTH } from '@/lib/chat/chatLimits';
import { AddReactionButton, MessageReactions } from '@/components/chat/MessageReactions';
import { chatLineId, useRoomReactions } from '@/hooks/useRoomReactions';
import { armChatChirpAudio, chirpForRemoteLine } from '@/lib/brain/chatChirp';
import { composeLine, splitLine } from '@/lib/chat/pictures/pictureLine';
import {
  getRoomChatMessages, onRoomChatHistory, onRoomChatMessage, requestRoomChatHistory, type RoomChatMessage,
} from '@/lib/streaming/webrtcSignalingBridge.standalone';

const COMPONENTS = { a: SwarmLink };
/** Lines carry their own id ahead of this mark (see `useBrainVoice`). */
const textOf = (m: RoomChatMessage) => m.text.slice(m.text.indexOf('\u0001') + 1);

/** The room's chat log, live and as other members already hold it. */
export function useMeetingMessages(roomId: string): RoomChatMessage[] {
  const [messages, setMessages] = useState(() => getRoomChatMessages(roomId));
  useEffect(() => {
    const refresh = () => setMessages(getRoomChatMessages(roomId));
    refresh();
    const offLive = onRoomChatMessage((m) => { if (m.roomId === roomId) refresh(); });
    const offHistory = onRoomChatHistory((id) => { if (id === roomId) refresh(); });
    const release = requestRoomChatHistory(roomId);
    return () => { offLive(); offHistory(); release(); };
  }, [roomId]);
  return messages;
}

/** How many lines arrived while the chat was out of sight. Chirps for each line of somebody else's. */
export function useUnreadChat(messages: readonly RoomChatMessage[], selfUserId: string, visible: boolean): number {
  const [seen, setSeen] = useState(messages.length);
  useEffect(() => { if (visible) setSeen(messages.length); }, [visible, messages.length]);

  const heard = useRef(messages.length);
  useEffect(() => { armChatChirpAudio(); }, []);
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (messages.length > heard.current && last && last.senderUserId !== selfUserId) {
      chirpForRemoteLine({ id: last.id, peerId: last.senderPeerId, authorId: last.senderUserId });
    }
    heard.current = messages.length;
  }, [messages, selfUserId]);
  return Math.max(0, messages.length - seen);
}

export function MeetingChat({ roomId, messages, selfUserId, onSend, label = 'Meeting chat', nameOf }: {
  roomId: string;
  messages: RoomChatMessage[];
  selfUserId: string;
  onSend: (text: string) => void;
  label?: string;
  /** A name to show instead of the account's, by peer id. */
  nameOf?: (peerId: string) => string | undefined;
}) {
  const [text, setText] = useState('');
  const { reactions, react } = useRoomReactions(roomId);
  const composer = usePictureComposer(`room:${roomId}`);
  const logRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  useEffect(() => {
    const log = logRef.current;
    if (log && followRef.current) log.scrollTop = log.scrollHeight;
  }, [messages]);
  const send = useCallback(() => {
    if (composer.preparing || (!text.trim() && !composer.pictures.length)) return;
    followRef.current = true;
    onSend(composeLine(text, composer.take()));
    setText('');
  }, [text, composer, onSend]);

  return (
    <div className="flex h-full min-h-0 flex-col" {...composer.zone}>
      <div
        ref={logRef}
        role="log"
        aria-label={label}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3"
        onScroll={(e) => {
          const el = e.currentTarget;
          followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {messages.length === 0 && <p className="text-sm text-foreground/60">No messages yet.</p>}
        {messages.map((m) => {
          const { words, pictures } = splitLine(textOf(m));
          const id = chatLineId(m);
          const author = m.senderUserId === selfUserId ? 'You' : nameOf?.(m.senderPeerId) || m.senderUsername || m.senderPeerId.slice(0, 11);
          return (
          <div key={m.id} className="group text-sm">
            <div className="flex items-center gap-2">
              <span className="truncate font-medium text-foreground">{author}</span>
              <time className="shrink-0 text-xs text-foreground/50">
                {new Date(m.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
              </time>
              <AddReactionButton tallies={reactions.get(id)} onReact={(emoji) => react(id, emoji)} />
            </div>
            <div className="prose prose-invert prose-sm max-w-none break-words text-foreground/90 [&_a]:text-primary [&_p]:my-1">
              <ReactMarkdown remarkPlugins={[remarkGfm, remarkAppLinks]} components={COMPONENTS}>
                {words.split(/\r?\n/).join('\n\n')}
              </ReactMarkdown>
            </div>
            <ChatPictures pictures={pictures} author={author === 'You' ? 'you' : author} />
            <MessageReactions tallies={reactions.get(id)} onReact={(emoji) => react(id, emoji)} />
          </div>
          );
        })}
      </div>
      <PictureTray composer={composer} />
      <form className="flex items-end gap-2 border-t border-border p-2" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <AddPictureButton composer={composer} />
        <Textarea
          aria-label="Message"
          placeholder="Message everyone"
          rows={1}
          maxLength={CHAT_MESSAGE_MAX_LENGTH}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
          }}
          className="max-h-32 min-h-10 resize-none"
        />
        <Button type="submit" size="icon" aria-label="Send" disabled={composer.preparing > 0 || (!text.trim() && !composer.pictures.length)}><Send className="h-4 w-4" /></Button>
      </form>
    </div>
  );
}
