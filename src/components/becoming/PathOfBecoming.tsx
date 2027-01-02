import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Sprout, Heart, Compass, Star, CheckCircle2, ArrowRight, Copy, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { listUserAchievementProgress } from '@/lib/achievementsStore';
import { ACCOUNT_RECORDS_EVENT } from '@/lib/account/recordEvents';
import { BECOMING_EVENT, becomingOf, keepBecoming } from '@/lib/becoming/store';
import { PATHS, PATH_BADGES, correctAnswer, shareableBadgeNames, nextBadge, type PathId, type PathBadge } from '@/lib/becoming/path';

const icons = { learning: Sprout, community: Heart, confidence: Compass, willpower: Star };
const empty = new Set<string>();
const supportChoices = [
  { label: 'I need company', response: 'You do not need a reason to ask for company. You could message someone you trust: “Would you have time to sit or talk with me?” They can say whether they are available.' },
  { label: 'I need a small step', response: 'Choose something manageable that matters to you. It can be tiny: open a page, ask a question, or make a start. Doing only part is fine.' },
  { label: 'I need to rest', response: 'Rest is part of the path. There is nothing to catch up on, and every milestone you have earned stays yours.' },
  { label: 'I want to start again', response: 'Welcome back. You can revisit any step or choose a different one. You have not fallen behind.' },
] as const;
type Progress = { earned: Set<string>; activity: Set<string>; unreadable: number };

/**
 * Only mount for the signed-in member. The private path is independent of
 * public achievement badges and carries no Credits or QCM.
 */
export function PathOfBecoming({ accountId }: { accountId: string }) {
  // Every account gets a separate component instance, including pending reads.
  return <Journey key={accountId} accountId={accountId} />;
}

function Journey({ accountId }: { accountId: string }) {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [failure, setFailure] = useState(false);
  const [selected, setSelected] = useState<PathId>('learning');
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [answer, setAnswer] = useState<number | null>(null);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  // A choice of support is a momentary prompt, not a stored health or activity record.
  const [support, setSupport] = useState<number | null>(null);

  // The effect belongs to this account; a late read must not appear in another account.
  useEffect(() => {
    let active = true;
    let generation = 0;
    const load = async () => {
      const read = ++generation;
      try {
        const [held, achievements] = await Promise.all([becomingOf(accountId), listUserAchievementProgress(accountId)]);
        if (!active || read !== generation) return;
        setProgress({ earned: new Set(held.records.map(r => r.id)), activity: new Set(achievements.filter(a => a.unlocked).map(a => a.achievementId)), unreadable: held.unreadable });
        setFailure(false);
      } catch {
        if (active && read === generation) setFailure(true);
      }
    };
    void load();
    const events = [BECOMING_EVENT, ACCOUNT_RECORDS_EVENT, 'achievement-unlocked'];
    events.forEach(event => window.addEventListener(event, load));
    return () => { active = false; events.forEach(event => window.removeEventListener(event, load)); };
  }, [accountId]);

  const path = PATHS.find(p => p.id === selected)!;
  const earned = progress?.earned ?? empty;
  const activity = progress?.activity ?? empty;
  const suggested = nextBadge(selected, earned);
  const shareNames = shareableBadgeNames(earned);
  const selectPath = (id: PathId) => {
    setSelected(id); setExpanded(null); setAnswer(null); setFeedback(''); setStatus('');
  };
  const expand = (badge: PathBadge) => {
    setExpanded(expanded === badge.id ? null : badge.id);
    setAnswer(null); setFeedback('');
  };
  const complete = async (badge: PathBadge) => {
    if (busy || !progress || failure || progress.unreadable > 0 || earned.has(badge.id)) return;
    if (badge.achievement && !activity.has(badge.achievement)) {
      setFeedback('Try this step first. The existing achievement will record your connection.');
      return;
    }
    if (badge.question && (answer === null || !correctAnswer(badge, answer))) {
      setFeedback('Not quite. Take another look at the step, or try again whenever you like.');
      return;
    }
    setBusy(true);
    try {
      await keepBecoming(accountId, { id: badge.id });
      const held = await becomingOf(accountId);
      if (!held.records.some(r => r.id === badge.id)) throw new Error('Milestone not recorded');
      setProgress(previous => previous && ({ ...previous, earned: new Set(held.records.map(r => r.id)), unreadable: held.unreadable }));
      setFeedback(badge.question?.explanation ?? 'This step is yours to celebrate.');
      setStatus(`${badge.title} earned. There is no rush to take another step.`);
    } catch {
      setFeedback('This step could not be saved just now. Nothing was taken away. Try again when you are ready.');
    } finally {
      setBusy(false);
    }
  };
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText('My Path of Becoming — learning and community milestones\n' + shareNames.join('\n'));
      setStatus('Copied badge names only. Nothing was posted; you can choose where to share them.');
    } catch { setStatus('Could not copy. Your badges are still here.'); }
  }, [shareNames]);
  const PathIcon = icons[selected];

  return (
    <Card id="path-of-becoming" className="scroll-mt-28 overflow-hidden border-emerald-400/25 bg-gradient-to-br from-emerald-950/40 via-background to-violet-950/30 p-5 sm:p-6 space-y-5">
      <div className="flex items-start gap-3">
        <div className="rounded-xl border border-emerald-300/30 bg-emerald-500/10 p-3 text-emerald-300"><Sprout aria-hidden="true" className="h-6 w-6" /></div>
        <div className="flex-1 min-w-0">
          <h2 className="font-display text-lg font-semibold text-foreground">The Path of Becoming</h2>
          <p className="text-sm text-foreground/75 mt-1">Learn, connect, grow. A personal journey, not a race. There is no finish line, streak, time limit or penalty for taking a break.</p>
        </div>
      </div>
      <div className="rounded-xl border border-foreground/10 bg-background/40 p-3 text-sm text-foreground/75">
        <p><strong className="text-emerald-200">You are welcome here, always.</strong> You can ask a trusted person for company, help or encouragement at any stage. You do not need to earn support.</p>
        <div className="flex flex-wrap gap-2 mt-3" aria-label="Choose support today">
          {supportChoices.map((choice, index) => <Button key={choice.label} type="button" size="sm" variant="outline" aria-pressed={support === index} onClick={() => setSupport(support === index ? null : index)}>{choice.label}</Button>)}
        </div>
        {support !== null && <p role="status" className="mt-3 text-emerald-200">{supportChoices[support].response}</p>}
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm"><Link className="underline text-emerald-200" to="/node-dashboard#connection-library">Find someone in my connection library</Link><Link className="underline text-emerald-200" to="/meetings">Find a meeting</Link></div>
        <p className="mt-2 text-xs text-foreground/60">These private milestones do not prove humanity or earn Credits. Existing achievement badges and medals remain unchanged.</p>
      </div>
      <Button variant={open ? 'outline' : 'default'} className="w-full sm:w-auto" onClick={() => setOpen(v => !v)} aria-expanded={open}>
        {open ? 'Close my path' : 'Open my path'} <ArrowRight className="h-4 w-4 ml-1" aria-hidden="true" />
      </Button>
      {open && <>
        <div aria-label="Choose any path" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {PATHS.map(p => {
            const Icon = icons[p.id];
            return <button key={p.id} type="button" aria-pressed={selected === p.id}
              className={`rounded-xl border p-3 text-left text-sm flex flex-col gap-2 focus-visible:ring-2 focus-visible:ring-emerald-300 ${selected === p.id ? 'border-emerald-400/60 bg-emerald-500/10 text-emerald-100' : 'border-foreground/15 bg-background/40 text-foreground/75'}`}
              onClick={() => selectPath(p.id)}><Icon className="h-5 w-5" aria-hidden="true" /><span className="font-medium">{p.title}</span></button>;
          })}
        </div>
        <div className="space-y-1">
          <h3 className="flex items-center gap-2 font-semibold"><PathIcon className="h-4 w-4 text-emerald-300" aria-hidden="true" />{path.title}</h3>
          <p className="text-sm text-foreground/70">{path.description}</p>
        </div>
        {failure ? <p role="alert" className="text-sm text-amber-300">Your progress could not be read. We will not overwrite it. Reopen this page to try again.</p> : !progress ? <p role="status" className="text-sm text-muted-foreground">Finding your milestones…</p> : <>
          {progress.unreadable > 0 && <p role="alert" className="text-sm text-amber-300">Some milestones could not be read. They were kept intact; earning new ones is paused until your progress can be read.</p>}
          <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/5 p-3 text-sm">
            <p className="font-medium text-emerald-200">{suggested ? 'A possible next step' : 'Your path continues'}</p>
            <p className="mt-1 text-foreground/80">{suggested ? suggested.step : path.welcome}</p>
            {suggested && <Button size="sm" variant="ghost" className="mt-1" onClick={() => { setExpanded(suggested.id); setAnswer(null); setFeedback(''); }}>Explore {suggested.title}</Button>}
          </div>
          <div className="space-y-2">
            {PATH_BADGES.filter(b => b.path === selected).map(badge => {
              const done = earned.has(badge.id);
              return <section key={badge.id} className="rounded-xl border border-foreground/10 bg-background/40 p-3">
                <button type="button" onClick={() => expand(badge)} aria-expanded={expanded === badge.id} aria-label={`${badge.title} ${done ? 'Earned' : 'Explore'}`}
                  className="flex w-full items-center gap-3 text-left focus-visible:ring-2 focus-visible:ring-emerald-300 rounded">
                  {done ? <CheckCircle2 aria-hidden="true" className="h-5 w-5 text-emerald-300 shrink-0" /> : <Star aria-hidden="true" className="h-5 w-5 text-foreground/40 shrink-0" />}
                  <span className="font-medium flex-1">{badge.title}</span><span className="text-xs text-foreground/65">{done ? 'Earned' : 'Explore'}</span>
                </button>
                {expanded === badge.id && <div className="mt-3 space-y-3 text-sm">
                  <p>{badge.step}</p>
                  {!done && badge.question && <fieldset className="space-y-2">
                    <legend className="font-medium mb-2">{badge.question.prompt}</legend>
                    {badge.question.answers.map((text, index) => <label key={text} className="flex items-start gap-2 rounded border border-foreground/10 p-2 cursor-pointer">
                      <input type="radio" name={badge.id} checked={answer === index} onChange={() => { setAnswer(index); setFeedback(''); }} disabled={busy} />
                      <span>{text}</span>
                    </label>)}
                  </fieldset>}
                  {!done && <p className="text-xs text-foreground/65">{badge.achievement ? (activity.has(badge.achievement) ? 'Your existing achievement records this activity.' : 'Make a peer connection to record this milestone.') : badge.question ? 'Check your understanding. You can try again as often as you like.' : 'Personal reflection, not a score or proof of kindness. Mark it when you have taken the step.'}</p>}
                  {!done && <Button size="sm" disabled={busy || progress.unreadable > 0 || (!!badge.achievement && !activity.has(badge.achievement)) || (!!badge.question && answer === null)} onClick={() => void complete(badge)}>
                    {badge.question ? 'Check understanding' : badge.achievement ? 'Celebrate this milestone' : 'I have taken this step'}
                  </Button>}
                  {feedback && <p role="status" className="text-sm text-emerald-200">{feedback}</p>}
                  {done && <p className="text-foreground/75"><strong>Whenever you are ready:</strong> {badge.next}</p>}
                </div>}
              </section>;
            })}
          </div>
          <div className="flex items-start gap-2 text-xs text-foreground/65">
            <Users aria-hidden="true" className="h-4 w-4 shrink-0 mt-0.5" />
            <p>Need company or backup? Ask a trusted person whenever you choose. Your progress is yours; it stays in your private account records and can travel to your own linked devices. No public ranking, surveillance or forced disclosure. Your own linked devices need to receive the records before they can restore them.</p>
          </div>
          {shareNames.length > 0 && <Button variant="outline" size="sm" className="h-auto min-h-9 max-w-full whitespace-normal text-left py-2" onClick={() => void copy()}><Copy aria-hidden="true" className="h-4 w-4 mr-1 shrink-0" />Copy my learning and community badge names</Button>}
          <div role="status" aria-live="polite" className="text-sm text-emerald-200">{status}</div>
        </>}
      </>}
    </Card>
  );
}
