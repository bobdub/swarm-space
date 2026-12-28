/**
 * BrainMoreMenu — a phone's top bar keeps only what is pressed all the time;
 * everything else is a named line in here, so nothing wraps or overlaps.
 */
import { MoreHorizontal, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { NO_LOOK } from '@/lib/brain/lookGuard';

export interface MoreAction {
  id: string;
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
}

export function BrainMoreMenu({ actions }: { actions: MoreAction[] }) {
  return (
    // Not modal: the joystick keeps working while it is open.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="icon" aria-label="More" title="More" className="bg-[hsla(265,70%,8%,0.7)]">
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="z-[95] w-60 max-w-[calc(100vw-1rem)]" {...NO_LOOK}>
        {actions.map(({ id, label, icon: Icon, onSelect }) => (
          <DropdownMenuItem key={id} className="min-h-11 gap-3" onSelect={onSelect}>
            <Icon className="h-4 w-4 shrink-0 text-primary" /> {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
