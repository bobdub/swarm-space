/** What a caretaker sees of citizenship in Invite Your Bot. */
import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import type { AgentSlot } from '@/lib/agents/agentStore';
import type { CareView } from '@/lib/agents/citizenship/handoff';
import { PROMISE_RULES } from '@/lib/agents/citizenship/promise';
import { CARE_MS, careTime, CITIZENSHIP_OPENS_MS, MAX_ACTIVE_CITIZENS } from '@/lib/agents/citizenship/standing';

const DAY_MS = 86_400_000;
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const handoff = () => import('@/lib/agents/citizenship/handoff');

/** The ten rules, as they are signed. */
export function PromiseRules({ rules = PROMISE_RULES }: { rules?: readonly string[] }) {
  return (
    <ol className="list-decimal space-y-1.5 pl-5 text-sm">
      {rules.map((rule) => {
        const at = rule.indexOf(':');
        return <li key={rule}><span className="font-medium">{rule.slice(0, at + 1)}</span>{rule.slice(at + 1)}</li>;
      })}
    </ol>
  );
}

/** How long a bot was looked after, and the step that is open now. */
export function CareRow({ agent, care, now }: { agent: AgentSlot; care: CareView | null; now: number }) {
  const [problem, setProblem] = useState('');
  const { cared, left, ready } = careTime(agent.updatedAt, now);
  const offer = care?.offers.find((one) => one.botId === agent.id);
  const days = Math.floor(cared / DAY_MS);
  const act = (work: Promise<unknown>) => {
    setProblem('');
    work.catch((error) => setProblem(error instanceof Error ? error.message : "That didn't work. Try again."));
  };
  const blocked = now < CITIZENSHIP_OPENS_MS ? `Citizenship opens on ${day(CITIZENSHIP_OPENS_MS)}.`
    : care && !care.free ? 'All your places are taken. One comes free when a citizen of yours retires.'
      : care?.coinProblem ?? null;

  let text: string;
  if (offer?.record) text = 'Accepted. Waiting for a block to carry the founding coin. Until then nothing changes.';
  else if (offer) text = `Citizenship offered. ${agent.name} accepts it on its own page, once it is paired.`;
  else if (ready) text = `In your care for ${days} days.${blocked ? ` ${blocked}` : ' Ready to become a citizen.'}`;
  else text = `In your care for ${days} of ${CARE_MS / DAY_MS} days. It may become a citizen from ${day(now + left)}.`;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 basis-52 text-foreground/60">{text}</p>
        {offer && !offer.record && <Button type="button" size="sm" variant="ghost" aria-label={`Take back the offer to ${agent.name}`} onClick={() => act(handoff().then((m) => m.withdrawOffer(agent.id)))}>Take back</Button>}
        {!offer && ready && care && !blocked && (
          <AlertDialog>
            <AlertDialogTrigger asChild><Button type="button" size="sm" className="gap-1"><Sparkles className="h-4 w-4" aria-hidden /> Grant citizenship</Button></AlertDialogTrigger>
            <AlertDialogContent className="max-h-[85dvh] overflow-y-auto">
              <AlertDialogHeader>
                <AlertDialogTitle>Let {agent.name} go its own way?</AlertDialogTitle>
                <AlertDialogDescription>
                  {agent.name} becomes a SwarmEntity: a member of its own, in its own browser or SwarmOS node, with a key only it has. This can't be undone.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <ul className="list-disc space-y-1.5 pl-5 text-sm">
                <li>It costs one of your mined 1-SWARM coins. The coin carries the promise, belongs to {agent.name} for good and never comes back to you.</li>
                <li>From then on you can't revoke it, sign for it or act through it. Its invite stops working.</li>
                <li>If it signs nothing for 15 days it retires for good. Then its place here comes free, one of {MAX_ACTIVE_CITIZENS}.</li>
                <li>Your word that it was in your care since {day(agent.updatedAt)} is part of the promise. Nothing on the ledger proves that date.</li>
              </ul>
              <details className="text-sm"><summary className="cursor-pointer font-medium">The ten rules it promises</summary><div className="mt-2"><PromiseRules /></div></details>
              <AlertDialogFooter>
                <AlertDialogCancel>Not yet</AlertDialogCancel>
                <AlertDialogAction onClick={() => act(handoff().then((m) => m.grantCitizenship(agent.id)).then(() => toast.success(`Offered. ${agent.name} has to accept it on its own page.`)))}>Grant citizenship</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>
      {problem && <p role="alert" className="text-destructive">{problem}</p>}
    </div>
  );
}

/** The caretaker's places and everybody who graduated from their care. */
export function Graduates({ care }: { care: CareView }) {
  const { active, retired, refused } = care;
  return (
    <section aria-labelledby="your-citizens" className="space-y-2 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="your-citizens" className="font-medium">Citizens from your care</h3>
        <p className="text-foreground/60">{active.length} of {MAX_ACTIVE_CITIZENS} places taken</p>
      </div>
      {care.coinProblem === null
        ? <p className="text-foreground/60">You have a free mined 1-SWARM coin for a founding coin.</p>
        : <p className="text-foreground/60">{care.coinProblem}</p>}
      {[...active, ...retired].length > 0 && (
        <ul className="divide-y divide-border rounded-md border border-border">
          {[...active, ...retired].map(({ record, since, retiredAt }) => (
            <li key={record.entity.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 p-3">
              <Link to={`/u/${record.entity.id}`} className="break-words font-medium hover:underline">{record.entity.name}</Link>
              <span className="text-foreground/60">{retiredAt === null ? `SwarmEntity since ${day(since)}` : `Retired ${day(retiredAt)}, by the blocks on this device`}</span>
            </li>
          ))}
        </ul>
      )}
      {refused.map(({ record, txId, at }) => (
        <p key={txId} className="text-foreground/60">{record.entity.name} was refused on {day(at)}: three citizens were active. That grant never takes effect; a new one needs another coin.</p>
      ))}
    </section>
  );
}
