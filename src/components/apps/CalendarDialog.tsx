import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { startOfDay } from 'date-fns';
import { Brain, FolderKanban, Loader2, Video } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useP2PContext } from '@/contexts/P2PContext';
import { useAuth } from '@/hooks/useAuth';
import { EVENT_NOTES_MAX, EVENT_TITLE_MAX, eventInstant, eventTag, eventText, meetingPlace, type EventPlace } from '@/lib/apps/eventPost';
import { selfLearnStamp } from '@/lib/brain/agent/learnConsent';
import { postAuthorFields, publishPost } from '@/lib/content/publishPost';
import { bindMentions } from '@/lib/mentions';
import { canUseMemberFeatures, guestSignupHref } from '@/lib/preview/guestAccess';
import { getProject, getUserProjects, isPrivateProject } from '@/lib/projects';
import { networkNow } from '@/lib/time/networkClock';
import type { Post, Project } from '@/types';

type PlaceKind = EventPlace['kind'];

const PLACES = [
  { kind: 'project', label: 'Project', icon: FolderKanban },
  { kind: 'meeting', label: 'Meeting room', icon: Video },
  { kind: 'brain', label: 'Brain', icon: Brain },
] as const;

interface CalendarDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Plan an event and post it, with its countdown, on your channel. */
export function CalendarDialog({ open, onOpenChange }: CalendarDialogProps) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const member = canUseMemberFeatures(user);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] w-[calc(100vw-1.5rem)] overflow-y-auto p-4 sm:max-w-3xl sm:p-6">
        <DialogHeader>
          <DialogTitle>Calendar</DialogTitle>
          <DialogDescription>
            Plan an event. It is posted on your channel with a countdown that reads the same for everyone.
          </DialogDescription>
        </DialogHeader>
        {member ? (
          <EventForm onPosted={() => onOpenChange(false)} />
        ) : (
          <Button asChild className="justify-self-start">
            <Link to={guestSignupHref(pathname)}>Create an account to post events</Link>
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

function EventForm({ onPosted }: { onPosted: () => void }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { announceContent, broadcastPost, getPeerId } = useP2PContext();
  const [kind, setKind] = useState<PlaceKind>('brain');
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [projectId, setProjectId] = useState('');
  const [roomName, setRoomName] = useState('');
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [day, setDay] = useState<Date | undefined>();
  const [time, setTime] = useState('19:00');
  const [problem, setProblem] = useState('');
  const [posting, setPosting] = useState(false);

  useEffect(() => {
    let live = true;
    getUserProjects()
      .then((mine) => { if (live) setProjects(mine); })
      .catch(() => { if (live) setProjects([]); });
    return () => { live = false; };
  }, []);

  const chosen = kind === 'project' ? projects?.find((p) => p.id === projectId) : undefined;
  const ready = !!title.trim() && !!day && !!time && (kind !== 'project' || !!chosen) && (kind !== 'meeting' || !!roomName.trim());

  const submit = async () => {
    if (!user || !day || !ready || posting) return;
    setProblem('');
    const at = eventInstant(day, time);
    if (at === null || at <= networkNow()) {
      setProblem('That time has already passed. Pick a later one.');
      return;
    }

    setPosting(true);
    let stored = false;
    let privateProjectId: string | null = null;
    try {
      let place: EventPlace = { kind: 'brain' };
      let project: Project | null = null;
      if (kind === 'project') {
        // Read it fresh: it may have been made private or deleted since the list loaded.
        project = await getProject(projectId);
        if (!project) { setProblem('That project is no longer on this device.'); return; }
        place = { kind: 'project', id: project.id, name: project.name };
      } else if (kind === 'meeting') {
        const host = getPeerId();
        const meeting = host ? meetingPlace(roomName, host) : null;
        if (!meeting) {
          setProblem(host ? 'Use letters or numbers in the room name.' : 'Your node is still starting, so the room has no address yet. Try again in a moment.');
          return;
        }
        place = meeting;
      }

      const content = eventText(title, notes);
      privateProjectId = project && isPrivateProject(project) ? project.id : null;
      const post: Post = {
        id: `post-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        ...(await postAuthorFields(user)),
        projectId: project?.id ?? null,
        type: 'text',
        content,
        mentions: await bindMentions(content, []),
        manifestIds: [],
        tags: [eventTag({ at, place })],
        createdAt: new Date().toISOString(),
        nsfw: false,
        likes: 0,
        comments: [],
        _origin: 'local',
        // Infinity doesn't learn from private-project posts.
        ...(privateProjectId ? {} : selfLearnStamp()),
      };
      await publishPost(post, { user, privateProjectId, broadcastPost, announceContent, onStored: () => { stored = true; } });
    } catch (error) {
      console.error('[Calendar] Failed to post event', error);
      // Once stored it is on the channel: asking to try again would post it twice.
      if (!stored) {
        setProblem('The event could not be posted. Please try again.');
        return;
      }
    } finally {
      setPosting(false);
    }

    window.dispatchEvent(new CustomEvent('p2p-posts-updated'));
    toast.success(privateProjectId ? 'Event posted in the project' : 'Event posted on your channel');
    onPosted();
    // A private project's posts are shown only on its own page.
    navigate(privateProjectId ? `/projects/${encodeURIComponent(privateProjectId)}` : '/profile?tab=posts');
  };

  return (
    <form className="grid min-w-0 gap-6 sm:grid-cols-[auto_minmax(0,1fr)]" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="space-y-3">
        <Calendar
          mode="single"
          selected={day}
          onSelect={setDay}
          disabled={{ before: startOfDay(networkNow()) }}
          className="mx-auto w-fit rounded-lg border-border p-0 sm:border sm:p-3"
        />
        <div className="space-y-2">
          <Label htmlFor="event-time">Time (yours)</Label>
          <Input id="event-time" type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
      </div>

      <div className="min-w-0 space-y-4">
        <div className="space-y-2">
          <Label htmlFor="event-title">Event title</Label>
          <Input id="event-title" autoComplete="off" maxLength={EVENT_TITLE_MAX} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>

        <div className="space-y-2">
          <Label id="event-place-label">Where</Label>
          <ToggleGroup
            type="single"
            variant="outline"
            aria-labelledby="event-place-label"
            className="flex-wrap justify-start"
            value={kind}
            onValueChange={(next) => { if (next) { setKind(next as PlaceKind); setProblem(''); } }}
          >
            {PLACES.map(({ kind: k, label, icon: Icon }) => (
              <ToggleGroupItem key={k} value={k} className="gap-2"><Icon className="h-4 w-4" />{label}</ToggleGroupItem>
            ))}
          </ToggleGroup>

          {kind === 'project' && projects?.length === 0 && (
            <p className="text-sm text-foreground/70">You aren't in any project yet.</p>
          )}
          {kind === 'project' && !!projects?.length && (
            <>
              <Select value={projectId} onValueChange={setProjectId}>
                <SelectTrigger aria-label="Project"><SelectValue placeholder="Choose a project" /></SelectTrigger>
                <SelectContent>
                  {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
              {chosen && (
                <p className="text-sm text-foreground/60">
                  {isPrivateProject(chosen) ? 'This project is private, so the event shows on its page, for its members only.' : "Also shown in the project's feed."}
                </p>
              )}
            </>
          )}
          {kind === 'meeting' && (
            <>
              <Input aria-label="Meeting room name" placeholder="Room name" autoComplete="off" maxLength={60} value={roomName} onChange={(e) => setRoomName(e.target.value)} />
              <p className="text-sm text-foreground/60">
                You host this room from this device, so open it here when the event starts. Anyone who sees the post can join.
              </p>
            </>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="event-notes">Notes (optional)</Label>
          <Textarea id="event-notes" rows={4} maxLength={EVENT_NOTES_MAX} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        <Button type="submit" className="w-full gap-2" disabled={!ready || posting}>
          {posting && <Loader2 className="h-4 w-4 animate-spin" />}
          {day ? 'Post event' : 'Pick a day to post'}
        </Button>
      </div>
    </form>
  );
}

export default CalendarDialog;
