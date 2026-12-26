/** Chat pictures over the app's mesh. */
import { hostedMesh } from '@/lib/hosted/hostedMesh';
import { getRoomChatMessages, onRoomChatHistory, onRoomChatMessage } from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { PictureExchange } from './pictureExchange';
import { splitLine, type PictureRef } from './pictureLine';
import { openPicture } from './pictureSeal';
import { keepPictures, readPicture } from './pictureStore';

let exchange: PictureExchange | null = null;

/** Hand pictures over, whatever page is open. Safe to call again. */
export function startChatPictures(): PictureExchange {
  if (exchange) return exchange;
  const started = exchange = new PictureExchange(hostedMesh());
  const note = (text: string) => { for (const { hash } of splitLine(text).pictures) started.noteNamed(hash); };
  onRoomChatMessage((message) => note(message.text));
  onRoomChatHistory((roomId) => { for (const message of getRoomChatMessages(roomId)) note(message.text); });
  return started;
}

/**
 * Show a picture as soon as it can be: from this device, or from a peer.
 * `null` means it is here and can't be opened. Returns how to stop looking.
 */
export function loadPicture(ref: PictureRef, show: (picture: Blob | null) => void, directPeerId?: string): () => void {
  let stopped = false;
  let release = () => {};
  const open = async (sealed: Uint8Array) => {
    const picture = await openPicture(ref, sealed);
    if (!stopped) show(picture);
  };
  void readPicture(ref.hash).catch(() => null).then((sealed) => {
    if (stopped) return;
    if (sealed) void open(sealed);
    else release = startChatPictures().want(ref.hash, (found) => void open(found), { only: directPeerId, keep: !!directPeerId });
  });
  return () => { stopped = true; release(); };
}

/** Pictures in these lines outlast those of ordinary room chat. */
export const keepPicturesOf = (lines: readonly string[]): Promise<void> =>
  keepPictures(lines.flatMap((text) => splitLine(text).pictures.map((p) => p.hash)));
