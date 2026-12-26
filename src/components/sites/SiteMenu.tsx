import { useEffect, useState } from 'react';
import { Ban, MoreVertical, Pin, PinOff, UserX } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { liftBlock } from '@/components/sites/liftBlock';
import { getCurrentUser } from '@/lib/auth';
import { blockAuthor, blockSite, pinSite, unpinSite, type BlockResult } from '@/lib/sites/siteStore';

export interface MenuSite { address: string; name: string; authorId: string; authorName: string; title: string }

const FAILED = 'That could not be saved on this device.';

/** Pin a site, after asking the browser not to clear this device's storage by itself. */
async function pin(site: MenuSite): Promise<void> {
  try {
    if (!(await pinSite(site.address))) { toast.error('This site is no longer known here.'); return; }
    toast.success(`${site.title} is pinned. This device keeps it and shares it while SWARM is open.`);
    void navigator.storage?.persist?.().catch(() => { /* the browser may still clear it when space runs out */ });
  } catch (error) {
    console.warn('[sites] pinning failed', error);
    toast.error(FAILED);
  }
}

async function unpin(address: string): Promise<void> {
  try { await unpinSite(address); } catch (error) {
    console.warn('[sites] unpinning failed', error);
    toast.error(FAILED);
  }
}

async function block(job: Promise<BlockResult>, id: string, what: string): Promise<void> {
  const result = await job;
  if (!result.ok) { toast.error(result.message); return; }
  toast.success(`${what} blocked. This device no longer keeps or shares it.`, {
    action: { label: 'Undo', onClick: () => liftBlock(id) },
  });
}

/** What this device should do with one site: pin it, or block it or its author. */
export function SiteMenu({ site, pinned }: { site: MenuSite; pinned: boolean }) {
  const [open, setOpen] = useState(false);
  const author = site.authorName || site.authorId;
  // A press inside the site's frame reaches this page only as a loss of focus.
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('blur', close);
    return () => window.removeEventListener('blur', close);
  }, [open]);
  return (
    // Not modal: that takes away the page's top padding while open, and the page jumps under the top bar.
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label={`Options for ${site.title}`}>
          <MoreVertical className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="z-[105] max-w-xs">
        {pinned ? (
          <DropdownMenuItem onSelect={() => void unpin(site.address)}><PinOff className="mr-2 h-4 w-4 shrink-0" />Unpin</DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={() => void pin(site)}><Pin className="mr-2 h-4 w-4 shrink-0" />Pin: keep and share it</DropdownMenuItem>
        )}
        {site.authorId !== getCurrentUser()?.id && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void block(blockSite(site, site.title), site.address, site.title)}>
              <Ban className="mr-2 h-4 w-4 shrink-0" />Block this site
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void block(blockAuthor(site, author), site.authorId, `Everything by ${author}`)}>
              <UserX className="mr-2 h-4 w-4 shrink-0" /><span className="truncate">Block all sites by {author}</span>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
