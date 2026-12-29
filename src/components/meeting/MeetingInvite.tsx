import { useState } from 'react';
import { Check, Loader2, Send, UserPlus } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { CopyLinkButton } from '@/components/av/CopyLinkButton';
import { DirectMessageUnlockGate } from '@/components/chat/DirectMessageUnlockGate';
import { InviteLinkToggle } from '@/components/routing/InviteLinkChoice';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { useWalletManuallyLocked } from '@/hooks/useGlobalChat';
import { appLinkOf, inSwarmBrowser } from '@/lib/routing/appLink';
import type { MeetingDirectState } from './MeetingDirect';

/** The words of an invite sent as a direct message. */
export function inviteLine(title: string, link: string): string {
  return `Join my meeting "${title}": ${link}`;
}

type Sent = 'sending' | 'sent' | 'failed';

/**
 * Invites people to a meeting: the link to copy, and for members a private message with the link to
 * anybody they are connected to. The message is the app's own direct message; the room never sees it.
 */
export function MeetingInvite({ title, url, direct, label = 'Invite', compact = false }: {
  title: string;
  /** The https link. */
  url: string;
  direct: MeetingDirectState;
  label?: string;
  /** On phones, the icon alone. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [app, setApp] = useState(inSwarmBrowser);
  const [sent, setSent] = useState<Record<string, Sent>>({});
  const locked = useWalletManuallyLocked();
  const { messenger } = direct;
  const others = direct.peers.filter((p) => !p.here);

  const send = async (peerId: string) => {
    if (!messenger || sent[peerId] === 'sending') return;
    setSent((was) => ({ ...was, [peerId]: 'sending' }));
    const record = await messenger.send(peerId, inviteLine(title, app ? appLinkOf(url) : url)).catch(() => null);
    setSent((was) => ({ ...was, [peerId]: record ? 'sent' : 'failed' }));
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) setSent({}); }}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="shrink-0 gap-2">
          <UserPlus className="h-4 w-4" />
          <span className={compact ? 'sr-only sm:not-sr-only' : undefined}>{label}</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Invite to {title}</DialogTitle>
          <DialogDescription>Anyone with the link can join, with or without an account.</DialogDescription>
        </DialogHeader>
        <CopyLinkButton url={url} />
        {messenger && (
          <section aria-label="Send the link in a private message" className="space-y-2">
            <h3 className="text-sm font-medium">Send it in a private message</h3>
            {locked ? <DirectMessageUnlockGate /> : (
              <>
                <InviteLinkToggle app={app} onChange={setApp} />
                {others.length === 0 && (
                  <p className="text-sm text-foreground/60">
                    {direct.peers.length === 0 ? 'Nobody is connected right now.' : 'Everybody you are connected to is already here.'}
                  </p>
                )}
                <ul aria-label="People you can invite" className="space-y-1">
                  {others.map((p) => {
                    const state = sent[p.peerId];
                    return (
                      <li key={p.peerId} className="flex min-h-11 items-center gap-2 rounded-lg px-1">
                        <Avatar avatarRef={p.avatarRef} username={p.displayName} displayName={p.displayName} size="sm" className="h-7 w-7" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm">{p.displayName}</span>
                          <span className="block truncate text-xs text-foreground/60">
                            {state === 'failed' ? 'Could not be sent. Try again.' : p.namespace}
                          </span>
                        </span>
                        <Button
                          type="button" size="sm" variant={state === 'sent' ? 'ghost' : 'secondary'} className="shrink-0 gap-1.5"
                          disabled={state === 'sending' || state === 'sent'}
                          aria-label={state === 'sent' ? `Invite sent to ${p.displayName}` : `Send invite to ${p.displayName}`}
                          onClick={() => void send(p.peerId)}
                        >
                          {state === 'sending' ? <Loader2 className="h-4 w-4 animate-spin" /> : state === 'sent' ? <Check className="h-4 w-4" /> : <Send className="h-4 w-4" />}
                          {state === 'sent' ? 'Sent' : 'Send'}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
