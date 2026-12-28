import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Brain, ChevronDown, Dices, FolderKanban, Users, X, type LucideIcon } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { NO_LOOK } from '@/lib/brain/lookGuard';
import { forgetOthers, goToChannel, useChannels, type Channel } from '@/lib/channels/channelStore';
import { cn } from '@/lib/utils';

const ICONS: Record<Channel['kind'], LucideIcon> = { brain: Brain, project: FolderKanban, meeting: Users, game: Dices };

function detail(channel: Channel): string | null {
  switch (channel.kind) {
    case 'brain': return null;
    case 'project': return 'Project';
    case 'meeting': return 'Meeting';
    case 'game': return `as ${channel.character.name}`;
  }
}

interface Props {
  /** The channel whose panel or page this is in; null when they are in none. */
  current: string | null;
  /** Words on the button, beside the count. */
  label?: string;
  className?: string;
}

/** The channels they were in before, folded away behind one button. Picking one switches to it. Nothing while there are none. */
export function ChannelMenu({ current, label, className }: Props) {
  const { channels, warning } = useChannels();
  const navigate = useNavigate();
  const [asking, setAsking] = useState<Channel | null>(null);
  const others = channels.filter((c) => c.id !== current);
  if (others.length === 0) return null;

  const go = (channel: Channel) => { goToChannel(channel); navigate(channel.path); };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button" size="sm" variant="ghost" title="Switch channel"
            aria-label={`Switch channel, ${others.length} other${others.length === 1 ? '' : 's'}`}
            className={cn('h-8 shrink-0 gap-0.5 px-1.5 text-xs tabular-nums', className)}
          >
            {label && <span className="mr-1">{label}</span>}
            {label ? others.length : `+${others.length}`}
            <ChevronDown className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64 max-w-[calc(100vw-1.5rem)]" {...NO_LOOK}>
          <DropdownMenuLabel className="text-xs font-normal text-foreground/60">Switching mutes you and turns off your camera and screen share.</DropdownMenuLabel>
          {others.map((channel) => {
            const Icon = ICONS[channel.kind];
            const more = detail(channel);
            return (
              <DropdownMenuItem key={channel.id} className="min-h-10 gap-2" onSelect={() => (warning ? setAsking(channel) : go(channel))}>
                <Icon className="h-4 w-4 shrink-0 text-primary" />
                <span className="min-w-0 flex-1 truncate">{channel.title}</span>
                {more && <span className="max-w-[45%] shrink-0 truncate text-xs opacity-70">{more}</span>}
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem className="gap-2 text-xs" onSelect={() => forgetOthers(current)}>
            <X className="h-4 w-4 shrink-0" /> Clear this list
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={asking !== null} onOpenChange={(open) => { if (!open) setAsking(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Switch to {asking?.title}?</AlertDialogTitle>
            <AlertDialogDescription>{warning}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay here</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (asking) go(asking); }}>Switch</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
