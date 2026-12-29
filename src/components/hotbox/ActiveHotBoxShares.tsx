import { useSyncExternalStore, type ReactNode } from 'react';
import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { BotCode } from '@/components/hotbox/BotCode';
import { RequestAnswer } from '@/components/hotbox/RequestAnswer';
import { ShareTasks } from '@/components/hotbox/ShareTasks';
import { clockTime, copyInvite, timeLeft } from '@/components/hotbox/hotBoxText';
import { Button } from '@/components/ui/button';
import { useHotBoxShares } from '@/hooks/useHotBoxShares';
import { connectedAgents, subscribeAgents } from '@/lib/agents/agentHost';
import { endShare, type HotBoxShare } from '@/lib/hotbox/hotboxStore';

const revoke = (share: HotBoxShare) => endShare(share.id).then(
  () => toast.success('Share ended'),
  (error) => { console.warn('[hotbox] revoke failed', error); toast.error("The share couldn't be ended. Try again."); },
);

interface ActiveHotBoxSharesProps {
  heading: string;
  /** Only this page's shares. */
  draftId?: string;
  /** Shown when there are none. */
  empty?: ReactNode;
}

/** Who may edit what right now, for how long, and the way to stop it. */
export function ActiveHotBoxShares({ heading, draftId, empty = 'No bot can edit this page.' }: ActiveHotBoxSharesProps) {
  const { shares, now, connected } = useHotBoxShares(draftId);
  const agents = useSyncExternalStore(subscribeAgents, connectedAgents);
  return (
    <section aria-label={heading} className="space-y-2">
      <h2 className="text-sm font-medium">{heading}</h2>
      {!shares.length ? <p className="text-sm text-foreground/60">{empty}</p> : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {shares.map((share) => {
            const bot = share.grant ?? share.request;
            const name = share.grant?.botName ?? share.request?.name;
            return (
              <li key={share.id} className="space-y-2 p-3 text-sm">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="break-words font-medium">
                      {name ?? 'Waiting for a bot'}{bot && <> <BotCode bot={bot.bot} /></>}
                    </p>
                    {!draftId && <p className="truncate text-foreground/70">{share.pageTitle}</p>}
                    <p className="text-foreground/60">
                      {share.grant ? (connected.has(share.id) || agents.has(share.grant.bot) ? 'Connected' : 'Not connected') : share.request ? 'Asks to edit' : 'Nobody has asked yet'}
                      {' · '}{timeLeft(share.expiresAt - now)} left
                      {share.lastEditAt && ` · ${share.edits} ${share.edits === 1 ? 'edit' : 'edits'}, last ${clockTime(share.lastEditAt)}`}
                    </p>
                  </div>
                  {!bot && (
                    <Button type="button" size="sm" variant="outline" className="shrink-0 gap-1" onClick={() => void copyInvite(share)}>
                      <Copy className="h-4 w-4" /> Copy invite
                    </Button>
                  )}
                  <Button type="button" size="sm" variant="destructive" className="shrink-0" aria-label={`Revoke ${name ?? 'invite'}`} onClick={() => void revoke(share)}>
                    Revoke
                  </Button>
                </div>
                {share.request && <RequestAnswer share={share} bot={share.request.bot} />}
                {share.grant && <ShareTasks share={share} name={share.grant.botName} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
