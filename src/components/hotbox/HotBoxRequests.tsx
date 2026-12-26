import { useRef, useState } from 'react';
import { BotCode } from '@/components/hotbox/BotCode';
import { RequestAnswer } from '@/components/hotbox/RequestAnswer';
import { timeLeft } from '@/components/hotbox/hotBoxText';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useHotBoxShares } from '@/hooks/useHotBoxShares';

/**
 * Asks the owner, on whatever screen they are, whether a bot may edit a page.
 * Closing it answers nothing: the request waits in the list of shares.
 */
export default function HotBoxRequests() {
  const { shares, now } = useHotBoxShares();
  const [later, setLater] = useState<ReadonlySet<string>>(new Set());
  const content = useRef<HTMLDivElement>(null);
  const share = shares.find(({ request }) => request && !later.has(request.bot));
  const request = share?.request;
  if (!share || !request) return null;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) setLater((seen) => new Set(seen).add(request.bot)); }}>
      {/* No button is focused, so a key meant for whatever was being typed answers nothing. */}
      <DialogContent ref={content} tabIndex={-1} onOpenAutoFocus={(event) => { event.preventDefault(); content.current?.focus(); }}>
        <DialogHeader>
          <DialogTitle>Let a bot edit this page?</DialogTitle>
          <DialogDescription>It followed your HotBox Share invite.</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          <dt className="text-foreground/60">Page</dt><dd className="break-words font-medium">{share.pageTitle}</dd>
          <dt className="text-foreground/60">It calls itself</dt><dd className="break-words">{request.name}</dd>
          <dt className="text-foreground/60">Its code</dt><dd><BotCode bot={request.bot} /></dd>
          <dt className="text-foreground/60">Ends in</dt><dd>{timeLeft(share.expiresAt - now)}</dd>
        </dl>
        <p className="text-sm text-foreground/70">
          It can read this page and save changes to your draft until the time is up or you press Revoke. It can't publish, and it can't
          reach your other pages, wallet, keys or settings. If your bot shows a different code, decline. Declining ends the invite.
        </p>
        <RequestAnswer share={share} bot={request.bot} />
      </DialogContent>
    </Dialog>
  );
}
