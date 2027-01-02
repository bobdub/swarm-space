import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Sprout, Heart, Compass, Star, CheckCircle2, ArrowRight, Copy, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { listUserAchievementProgress } from '@/lib/achievementsStore';
import { ACCOUNT_RECORDS_EVENT } from '@/lib/account/recordEvents';
import { BECOMING_EVENT, becomingOf, keepBecoming } from '@/lib/becoming/store';
import { PATHS, PATH_BADGES, correctAnswer, shareableBadgeNames, nextBadge, type PathId, type PathBadge } from '@/lib/becoming/path';

const icons = { learning: Sprout, community: Heart, creation: Compass, stewardship: Star };
const empty = new Set<string>();
const supportChoices = [
  { label: 'Show me a new feature', response: 'Open The Curious Lantern and choose any lesson about the mesh, keys or site editor.' },
  { label: 'Find someone to learn with', response: 'Use your Connection Library or Meetings to find a member who wants to learn or demonstrate a SWARM feature together.' },
  { label: 'Find a project to try', response: 'Explore The Wild Voice for small creative projects, or ask a creator whether they would welcome a contribution.' },
  { label: 'Pick up my thread', response: 'Welcome back to SWARM. All your recorded milestones are still yours. Return to an earlier project or try a new feature, in any order.' },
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
  // A navigation nudge is momentary; no behavioural record is stored.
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
      setFeedback('Try this SWARM activity first. Your existing achievement will record it.');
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
      await navigator.clipboard.writeText('My Path of Beecoming — SWARM learning and participation milestones\n' + shareNames.join('\n'));
      setStatus('Copied badge names only. Nothing was posted; you can choose where to share them.');
    } catch { setStatus('Could not copy. Your badges are still here.'); }
  }, [shareNames]);
  const PathIcon = icons[selected];

  return (
    <Card id="path-of-becoming" className="scroll-mt-28 overflow-hidden border-emerald-400/25 bg-gradient-to-br from-emerald-950/40 via-background to-violet-950/30 p-5 sm:p-6 space-y-5">
      <div className="flex items-start gap-3">
        <div className="rounded-xl border border-emerald-300/30 bg-emerald-500/10 p-3 text-emerald-300"><Sprout aria-hidden="true" className="h-6 w-6" /></div>
        <div className="flex-1 min-w-0">
          <h2 className="font-display text-lg font-semibold text-foreground">The Path of Beecoming</h2>
          <p className="text-sm text-foreground/75 mt-1">Discover SWARM, contribute to the Imaginarium, and collect the names of the things you learn and do. No finish line, leaderboard, or expiry.</p>
        </div>
      </div>
      <div className="rounded-xl border border-foreground/10 bg-background/40 p-3 text-sm text-foreground/75">
        <p><strong className="text-emerald-200">The mesh is yours to explore.</strong> Ask another member about SWARM, learn a feature or make something together. You do not need a badge to participate.</p>
        <div className="flex flex-wrap gap-2 mt-3" aria-label="Choose a way to explore SWARM">
          {supportChoices.map((choice, index) => <Button key={choice.label} type="button" size="sm" variant="outline" className="max-w-full h-auto min-h-9 whitespace-normal text-left py-2" aria-pressed={support === index} onClick={() => setSupport(support === index ? null : index)}>{choice.label}</Button>)}
        </div>
        {support !== null && <p role="status" className="mt-3 text-emerald-200">{supportChoices[support].response}</p>}
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm"><Link className="underline text-emerald-200" to="/node-dashboard#connection-library">Find someone in my connection library</Link><Link className="underline text-emerald-200" to="/meetings">Find a meeting</Link></div>
        <p className="mt-2 text-xs text-foreground/60">These are SWARM learning and participation badges. They do not prove humanity or earn Credits. Existing achievement badges and medals remain unchanged.</p>
      </div>
      <Button variant={open ? 'outline' : 'default'} className="w-full sm:w-auto" onClick={() => setOpen(v => !v)} aria-expanded={open}>
        {open ? 'Close my path' : 'Open my path'} <ArrowRight className="h-4 w-4 ml-1" aria-hidden="true" />
      </Button>
      {open && <>
        <div aria-label="Choose any path" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {PATHS.map(p => {
            const Icon = icons[p.id];
            return <button key={p.id} type="button" aria-pressed={selected === p.id} aria-label={`${p.title}: ${p.subtitle}`}
              className={`rounded-xl border p-3 text-left text-sm flex flex-col gap-2 focus-visible:ring-2 focus-visible:ring-emerald-300 ${selected === p.id ? 'border-emerald-400/60 bg-emerald-500/10 text-emerald-100' : 'border-foreground/15 bg-background/40 text-foreground/75'}`}
              onClick={() => selectPath(p.id)}><Icon className="h-5 w-5" aria-hidden="true" /><span className="font-medium">{p.title}</span><span className="text-xs text-foreground/60">{p.subtitle}</span></button>;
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
                  {!done && <p className="text-xs text-foreground/65">{badge.achievement ? (activity.has(badge.achievement) ? 'Your existing achievement records this activity.' : 'Complete the relevant SWARM achievement to record this milestone.') : badge.question ? 'Check your understanding. You can try again as often as you like.' : 'Self-recorded SWARM participation, not a score or proof of merit. Mark it after completing the activity.'}</p>}
                  {!done && <Button size="sm" disabled={busy || progress.unreadable > 0 || (!!badge.achievement && !activity.has(badge.achievement)) || (!!badge.question && answer === null)} onClick={() => void complete(badge)}>
                    {badge.question ? 'Check understanding' : badge.achievement ? 'Celebrate this milestone' : 'I completed this SWARM activity'}
                  </Button>}
                  {feedback && <p role="status" className="text-sm text-emerald-200">{feedback}</p>}
                  {done && <p className="text-foreground/75"><strong>Whenever you are ready:</strong> {badge.next}</p>}
                </div>}
              </section>;
            })}
          </div>
          <div className="flex items-start gap-2 text-xs text-foreground/65">
            <Users aria-hidden="true" className="h-4 w-4 shrink-0 mt-0.5" />
            <p>Your SWARM learning and participation milestones are private account records. They can travel to your own linked devices, which must receive them before restoring them. Choose which badge names to share yourself. No public ranking or automatic disclosure.</p>
          </div>
          {shareNames.length > 0 && <Button variant="outline" size="sm" className="h-auto min-h-9 max-w-full whitespace-normal text-left py-2" onClick={() => void copy()}><Copy aria-hidden="true" className="h-4 w-4 mr-1 shrink-0" />Copy my SWARM badge names</Button>}
          <div role="status" aria-live="polite" className="text-sm text-emerald-200">{status}</div>
        </>}
      </>}
    </Card>
  );
}
