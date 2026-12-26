import { useEffect, useState } from 'react';
import { Waypoints } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { relatedSites, type SiteResult } from '@/lib/sites/siteSearch';
import { lacksPage, subscribeSites } from '@/lib/sites/siteStore';
import { preloadSites } from '@/lib/sites/siteSynapse';

/** Sites arrive in bursts when a peer connects. */
const SETTLE_MS = 2_000;

/** The pages most like the open one, found on this device, which are also fetched ahead. Shows nothing when there are none. */
export function RelatedSites({ address }: { address: string }) {
  const [related, setRelated] = useState<SiteResult[]>([]);

  useEffect(() => {
    let live = true;
    let asked = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      const found = await relatedSites(address);
      if (!live) return;
      setRelated(found);
      const addresses = found.map((site) => site.address);
      if (addresses.join() === asked) return;
      asked = addresses.join();
      preloadSites(addresses);
    };
    const later = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void look().catch((err) => console.warn('[sites] related pages failed', err)), ms);
    };
    // After the page itself has been drawn.
    later(300);
    const stop = subscribeSites(() => later(SETTLE_MS));
    return () => { live = false; clearTimeout(timer); stop(); preloadSites([]); };
  }, [address]);

  if (!related.length) return null;
  return (
    // Not modal: locking the page's scrolling would shift what is being read.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost" className="shrink-0 gap-1" aria-label="Related pages">
          <Waypoints className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">Related</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72 max-w-[90vw]">
        <DropdownMenuLabel>Related pages</DropdownMenuLabel>
        {related.map((site) => (
          <DropdownMenuItem key={site.address} asChild>
            <Link to={`/sites/${site.address}`} className="flex-col items-start gap-0">
              <span className="w-full truncate font-medium">{site.title}</span>
              <span className="w-full truncate text-xs text-muted-foreground">
                swarm://{site.name} by {site.authorName || site.authorId}{lacksPage(site.address) ? '' : ' · ready'}
              </span>
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
