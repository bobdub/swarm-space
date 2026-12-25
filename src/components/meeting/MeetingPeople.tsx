import { useState } from 'react';
import { Mic, MicOff, UserX } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { MeetingPerson, RemovedEntry } from '@/lib/meeting/meetingModeration';

export interface MeetingMember extends MeetingPerson {
  name: string;
  isSelf: boolean;
  isHost: boolean;
  muted: boolean;
  /** Muted by the host, and only the host can lift it. */
  hostMuted: boolean;
}

export interface HostControls {
  allowUnmute: boolean;
  removed: RemovedEntry[];
  onMute: (who: MeetingPerson) => void;
  onLiftMute: (who: MeetingPerson) => void;
  onRemove: (who: MeetingPerson) => void;
  onReadmit: (who: MeetingPerson) => void;
  onAllowUnmute: (allow: boolean) => void;
}

/** Who is here. The host also gets mute and remove buttons. */
export function MeetingPeople({ members, host }: { members: MeetingMember[]; host: HostControls | null }) {
  const [removing, setRemoving] = useState<MeetingMember | null>(null);
  return (
    <div className="h-full overflow-y-auto px-3 py-3">
      <ul aria-label="People in this meeting" className="space-y-1">
        {members.map((m) => (
          <li key={m.peerId} className="flex min-h-10 items-center gap-2 text-sm">
            {m.muted
              ? <MicOff aria-label="Muted" className="h-4 w-4 shrink-0 text-foreground/50" />
              : <Mic aria-label="Mic on" className="h-4 w-4 shrink-0 text-primary" />}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-foreground">{m.name}{m.isSelf && ' (you)'}</span>
              {(m.isHost || m.hostMuted) && (
                <span className="block text-xs text-foreground/60">{m.isHost ? 'Host' : 'Muted by the host'}</span>
              )}
            </span>
            {host && !m.isSelf && (
              <>
                {m.hostMuted ? (
                  <Button size="sm" variant="outline" aria-label={`Let ${m.name} speak`} onClick={() => host.onLiftMute(m)}>Let speak</Button>
                ) : (
                  <Button size="sm" variant="outline" aria-label={`Mute ${m.name}`} onClick={() => host.onMute(m)}>Mute</Button>
                )}
                <Button size="icon" variant="ghost" className="h-9 w-9 shrink-0 text-destructive" aria-label={`Remove ${m.name}`} title="Remove" onClick={() => setRemoving(m)}>
                  <UserX className="h-4 w-4" />
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>

      {host && (
        <div className="mt-5 flex items-center justify-between gap-3 border-t border-border pt-4">
          <Label htmlFor="meeting-allow-unmute" className="text-sm font-normal leading-snug">
            People I mute can unmute themselves
          </Label>
          <Switch id="meeting-allow-unmute" checked={host.allowUnmute} onCheckedChange={host.onAllowUnmute} />
        </div>
      )}

      {host && host.removed.length > 0 && (
        <section className="mt-5 border-t border-border pt-4">
          <h2 className="mb-1 text-sm font-medium">Removed</h2>
          <ul className="space-y-1">
            {host.removed.map((r) => (
              <li key={r.peerId} className="flex min-h-10 items-center justify-between gap-2 text-sm">
                <span className="truncate text-foreground/70">{r.name || 'Guest'}</span>
                <Button size="sm" variant="ghost" aria-label={`Let ${r.name || 'Guest'} back in`} onClick={() => host.onReadmit(r)}>Let back in</Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <AlertDialog open={!!removing} onOpenChange={(open) => { if (!open) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              They leave the meeting now and can't join this room again unless you let them back in.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (removing) host?.onRemove(removing); }}>Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
