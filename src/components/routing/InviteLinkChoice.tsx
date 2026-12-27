import type { ReactElement } from 'react';
import { Slot } from '@radix-ui/react-slot';
import { AppWindow, Globe } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { appLinkOf, inSwarmBrowser } from '@/lib/routing/appLink';

interface InviteLinkMenuProps {
  /** The https link. */
  url: string;
  onPick: (link: string) => void;
  /** The button that copies the link. */
  children: ReactElement;
}

/** In Swarm Browser the button asks which kind of link to copy. On the website it copies the web link at once. */
export function InviteLinkMenu({ url, onPick, children }: InviteLinkMenuProps) {
  if (!inSwarmBrowser()) return <Slot onClick={() => onPick(url)}>{children}</Slot>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-[calc(100vw-1rem)]">
        <DropdownMenuItem className="gap-2" onSelect={() => onPick(appLinkOf(url))}>
          <AppWindow className="h-4 w-4 shrink-0" aria-hidden />
          <span>swarm:// link<span className="block text-xs text-muted-foreground">For people with Swarm Browser</span></span>
        </DropdownMenuItem>
        <DropdownMenuItem className="gap-2" onSelect={() => onPick(url)}>
          <Globe className="h-4 w-4 shrink-0" aria-hidden />
          <span>https:// link<span className="block text-xs text-muted-foreground">Opens in any web browser</span></span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The same choice above a box that shows the link. Nothing on the website, where there is only the web link. */
export function InviteLinkToggle({ app, onChange }: { app: boolean; onChange: (app: boolean) => void }) {
  if (!inSwarmBrowser()) return null;
  const kind = (value: boolean, label: string) => (
    <Button type="button" size="sm" variant={app === value ? 'secondary' : 'ghost'} aria-pressed={app === value} className="h-7 flex-1 text-xs" onClick={() => onChange(value)}>{label}</Button>
  );
  return (
    <div className="space-y-1">
      <div role="group" aria-label="Kind of link" className="flex gap-1 rounded-md border border-border p-0.5">
        {kind(true, 'swarm://')}
        {kind(false, 'https://')}
      </div>
      <p className="text-xs text-muted-foreground">{app ? 'For people with Swarm Browser.' : 'Opens in any web browser.'}</p>
    </div>
  );
}
