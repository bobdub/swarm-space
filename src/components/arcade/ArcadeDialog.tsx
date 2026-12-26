import type { ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface ArcadeDialogProps {
  title: string;
  /** What the cross is called. */
  closeLabel: string;
  onClose: () => void;
  /** A game takes the whole screen; everything else a panel over the room. */
  full?: boolean;
  children: ReactNode;
}

/** A window over everything, the Brain's own buttons included. */
export function ArcadeDialog({ title, closeLabel, onClose, full, children }: ArcadeDialogProps) {
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className={cn('fixed inset-0 bg-black/70', full ? 'z-[110]' : 'z-[100]')} />
        <Dialog.Content
          aria-describedby={undefined}
          // Keys meant for this window must not walk your avatar about behind it, or reach anything else there.
          data-owns-keys=""
          onKeyDown={(event) => event.stopPropagation()}
          // The keyboard belongs to the game at once, not to the button that leaves it.
          onOpenAutoFocus={(event) => {
            const game = full && (event.currentTarget as HTMLElement).querySelector<HTMLElement>('iframe, webview');
            if (game) { event.preventDefault(); game.focus(); }
          }}
          // Beside a game there is nothing to press, and a stray touch must not end it.
          onInteractOutside={(event) => { if (full) event.preventDefault(); }}
          className={cn(
            'fixed flex flex-col bg-background text-foreground outline-none',
            full ? 'inset-0 z-[110]' : 'inset-x-2 inset-y-3 z-[100] mx-auto max-w-4xl overflow-hidden rounded-lg border border-border shadow-xl sm:inset-y-10',
          )}
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5">
            <Dialog.Title className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <Button type="button" variant="ghost" size="sm" className="gap-1"><X className="h-4 w-4" aria-hidden />{closeLabel}</Button>
            </Dialog.Close>
          </div>
          <div data-scrolls className={cn('min-h-0 flex-1', !full && 'overflow-y-auto overscroll-contain p-4')}>{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
