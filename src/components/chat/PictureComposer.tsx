import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ImagePlus, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  addPictures, getPictureDraft, removePicture, returnPictures, subscribePictureDrafts, takePictures,
} from '@/lib/chat/pictures/pictureDraft';
import type { PictureRef } from '@/lib/chat/pictures/pictureLine';
import { loadPicture } from '@/lib/chat/pictures/chatPictures';
import { PICTURE_ACCEPT } from '@/lib/chat/pictures/pictureSeal';
import { cn } from '@/lib/utils';

const picturesIn = (data: DataTransfer | null): File[] => [...data?.files ?? []].filter((f) => f.type.startsWith('image/'));

/**
 * Pictures for a chat's next message, by button, paste or drop. Spread `zone`
 * on the chat itself. `key` is the chat's, as for `useChatDraft`.
 */
export function usePictureComposer(key: string | null | undefined) {
  const own = useId();
  const draftKey = key || own;
  const draft = useSyncExternalStore(subscribePictureDrafts, () => getPictureDraft(draftKey));

  const add = useCallback((files: File[]) => {
    if (files.length) void addPictures(draftKey, files).then((problems) => { for (const problem of problems) toast.error(problem); });
  }, [draftKey]);

  const zone = useMemo(() => ({
    onPaste: (e: React.ClipboardEvent) => {
      // Office programs put a picture of the text beside the text: the words are meant.
      if (e.clipboardData.types.includes('text/plain')) return;
      const files = picturesIn(e.clipboardData);
      if (files.length) { e.preventDefault(); add(files); }
    },
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); },
    onDrop: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      add(picturesIn(e.dataTransfer));
    },
  }), [add]);

  const take = useCallback(() => takePictures(draftKey), [draftKey]);
  const giveBack = useCallback((pictures: readonly PictureRef[]) => returnPictures(draftKey, pictures), [draftKey]);
  const remove = useCallback((hash: string) => removePicture(draftKey, hash), [draftKey]);
  return { ...draft, add, zone, take, giveBack, remove };
}

type Composer = ReturnType<typeof usePictureComposer>;

export function AddPictureButton({ composer, disabled, className }: { composer: Composer; disabled?: boolean; className?: string }): JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={PICTURE_ACCEPT}
        multiple
        hidden
        data-testid="chat-picture-input"
        onChange={(e) => {
          composer.add([...e.target.files ?? []]);
          e.target.value = ''; // so that the same picture can be picked again
        }}
      />
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className={cn('h-10 w-10 shrink-0 self-end text-foreground/60 hover:text-foreground md:h-9 md:w-9', className)}
        onClick={() => input.current?.click()}
        disabled={disabled}
        aria-label="Add picture"
        title="Add picture"
      >
        <ImagePlus className="h-4 w-4" />
      </Button>
    </>
  );
}

function Thumb({ picture, onRemove }: { picture: PictureRef; onRemove: () => void }): JSX.Element {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let made: string | null = null;
    const stop = loadPicture(picture, (blob) => { if (blob) setUrl(made = URL.createObjectURL(blob)); });
    return () => { stop(); if (made) URL.revokeObjectURL(made); };
  }, [picture]);
  return (
    <div className="relative h-16 w-16 shrink-0 rounded-md bg-foreground/10">
      {url && <img src={url} alt="Picture to send" className="h-full w-full rounded-md object-cover" />}
      <button
        type="button"
        onClick={onRemove}
        aria-label="Remove picture"
        className="absolute -right-1.5 -top-1.5 rounded-full border border-border bg-background p-1 text-foreground hover:bg-muted"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}

/** What will go out with the next message. */
export function PictureTray({ composer }: { composer: Composer }): JSX.Element | null {
  const { pictures, preparing, remove } = composer;
  if (!pictures.length && !preparing) return null;
  return (
    <div className="flex shrink-0 flex-wrap gap-3 border-t border-border px-3 pb-1 pt-3" aria-label="Pictures to send">
      {pictures.map((p) => <Thumb key={p.hash} picture={p} onRemove={() => remove(p.hash)} />)}
      {preparing > 0 && (
        <div role="status" className="flex h-16 w-16 items-center justify-center rounded-md bg-foreground/10 text-foreground/60">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span className="sr-only">Preparing picture</span>
        </div>
      )}
    </div>
  );
}
