import { useEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Download, ImageOff, Loader2, X } from 'lucide-react';
import { NO_LOOK } from '@/lib/brain/lookGuard';
import { loadPicture } from '@/lib/chat/pictures/chatPictures';
import type { PictureRef } from '@/lib/chat/pictures/pictureLine';
import { cn } from '@/lib/utils';

const MAX_HEIGHT_PX = 256;
/** After this long, say what is being waited for. */
const PATIENCE_MS = 12_000;

/** The picture's address once it is here. It is looked for only when it comes into view. */
function usePicture(ref: PictureRef, box: React.RefObject<HTMLElement>, directPeerId?: string): { url: string | null; broken: boolean; slow: boolean } {
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  const [url, setUrl] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (near || !box.current) return;
    const watch = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setNear(true); }, { rootMargin: '200px' });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [near, box]);

  const { hash, key, type, width, height } = ref;
  useEffect(() => {
    if (!near) return;
    let made: string | null = null;
    const patience = setTimeout(() => setSlow(true), PATIENCE_MS);
    const stop = loadPicture({ hash, key, type, width, height }, (picture) => {
      clearTimeout(patience);
      if (!picture) { setBroken(true); return; }
      made = URL.createObjectURL(picture);
      setUrl(made);
    }, directPeerId);
    return () => {
      clearTimeout(patience);
      stop();
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [near, hash, key, type, width, height, directPeerId]);

  return { url, broken, slow };
}

function ChatPicture({ picture, author, directPeerId }: { picture: PictureRef; author: string; directPeerId?: string }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const { url, broken, slow } = usePicture(picture, box, directPeerId);
  const [unreadable, setUnreadable] = useState(false);
  const { width, height, type } = picture;
  const label = `Picture from ${author}`;
  const failed = broken || unreadable;

  return (
    <div
      ref={box}
      className="max-w-full overflow-hidden rounded-md bg-foreground/10"
      // The room it needs is kept from the start, so the chat doesn't jump when it arrives.
      style={{ width: Math.max(96, Math.min(width, (MAX_HEIGHT_PX * width) / height)), aspectRatio: `${width} / ${height}`, minHeight: 48, maxHeight: MAX_HEIGHT_PX }}
    >
      {url && !failed ? (
        <DialogPrimitive.Root>
          <DialogPrimitive.Trigger asChild>
            <button type="button" className="block h-full w-full cursor-zoom-in" aria-label={`Open ${label.toLowerCase()}`}>
              <img src={url} alt={label} className="h-full w-full object-contain" onError={() => setUnreadable(true)} />
            </button>
          </DialogPrimitive.Trigger>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-[90] bg-black/85" />
            <DialogPrimitive.Content
              {...NO_LOOK}
              aria-describedby={undefined}
              className="fixed inset-0 z-[91] flex items-center justify-center p-4 pt-16 focus:outline-none"
            >
              <DialogPrimitive.Title className="sr-only">{label}</DialogPrimitive.Title>
              {/* A tap beside the picture closes it. */}
              <DialogPrimitive.Close className="absolute inset-0 cursor-zoom-out" aria-hidden tabIndex={-1} />
              <img src={url} alt={label} className="relative max-h-full max-w-full rounded-md object-contain" />
              <div className="absolute right-3 top-[calc(0.75rem+env(safe-area-inset-top))] flex gap-2">
                <a href={url} download={`picture.${type === 'jpeg' ? 'jpg' : type}`} aria-label="Save picture" title="Save picture" className="rounded-full bg-black/70 p-2.5 text-white hover:bg-black">
                  <Download className="h-5 w-5" />
                </a>
                <DialogPrimitive.Close aria-label="Close" className="rounded-full bg-black/70 p-2.5 text-white hover:bg-black">
                  <X className="h-5 w-5" />
                </DialogPrimitive.Close>
              </div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      ) : (
        <div role="status" className="flex h-full min-h-12 w-full flex-col items-center justify-center gap-1 p-2 text-center text-[11px] text-foreground/60">
          {failed ? <ImageOff className="h-4 w-4" /> : <Loader2 className="h-4 w-4 animate-spin" />}
          {failed ? 'This picture can\'t be shown.' : slow ? 'Waiting for someone who has it' : <span className="sr-only">Loading picture</span>}
        </div>
      )}
    </div>
  );
}

/** The pictures of one chat line. In a direct message only the other person's device is asked for them. */
export function ChatPictures({ pictures, author, directPeerId, className }: {
  pictures: readonly PictureRef[];
  author: string;
  directPeerId?: string;
  className?: string;
}): JSX.Element | null {
  if (!pictures.length) return null;
  return (
    <div className={cn('my-1 flex flex-wrap gap-1.5', className)}>
      {pictures.map((picture) => <ChatPicture key={picture.hash} picture={picture} author={author} directPeerId={directPeerId} />)}
    </div>
  );
}
