import { useEffect, useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { ActiveHotBoxShares } from '@/components/hotbox/ActiveHotBoxShares';
import { SiteMenu } from '@/components/sites/SiteMenu';
import { liftBlock } from '@/components/sites/liftBlock';
import { SiteResults, SiteSearchBox } from '@/components/sites/SiteSearch';
import { SiteStatus } from '@/components/sites/SiteStatus';
import { TopNavigationBar } from '@/components/TopNavigationBar';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { canUseMemberFeatures } from '@/lib/preview/guestAccess';
import { listBlocks, type SiteBlock } from '@/lib/sites/siteBlocks';
import { isPinned, listMySites, listPinned, listSites, subscribeSites, type SiteListing, type SwarmSite } from '@/lib/sites/siteStore';

interface Lists { mine: SiteListing[]; pinned: SiteListing[]; kept: SiteListing[]; blocks: SiteBlock[] }

const listed = ({ content, head: _head, ...site }: SwarmSite): SiteListing =>
  ({ ...site, title: content.title, ...(isPinned(site.address) && { pinned: true as const }) });

async function readLists(): Promise<Lists> {
  const [mine, pinned, kept] = await Promise.all([listMySites(), listPinned(), listSites()]);
  return { mine: mine.map(listed), pinned, kept: kept.map(listed).filter((site) => !site.pinned), blocks: listBlocks() };
}

/** `/sites`, which the browser's + button opens: search, a new page, the sites you published, and the ones this device keeps, pins and blocks. `?q=` is a search. */
export default function Sites() {
  const { user } = useAuth();
  const account = user?.id;
  const [lists, setLists] = useState<Lists | null>(null);
  const [failed, setFailed] = useState(false);
  const [params, setParams] = useSearchParams();
  const query = params.get('q')?.trim() ?? '';

  useEffect(() => {
    let live = true;
    const load = () => readLists().then(
      (next) => { if (live) { setLists(next); setFailed(false); } },
      (error) => {
        console.warn('[Sites] the lists could not be read', error);
        if (live) setFailed(true);
      },
    );
    void load();
    const stop = subscribeSites(() => void load());
    return () => { live = false; stop(); };
  }, [account]);

  return (
    <div className="min-h-screen">
      <TopNavigationBar />
      <main className="mx-auto w-full max-w-3xl space-y-8 px-3 pb-24 pt-4">
        <header>
          <h1 className="text-lg font-semibold tracking-tight">Sites</h1>
          <p className="text-sm text-foreground/70">Pages made by members and passed from peer to peer.</p>
        </header>
        <SiteSearchBox key={query} query={query} onSearch={(q) => setParams(q ? { q } : {})} />
        {query && <SiteResults query={query} />}
        <section aria-labelledby="create-page" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-dashed border-border p-4">
          <div>
            <h2 id="create-page" className="text-sm font-medium">Create New Page</h2>
            <p className="text-sm text-foreground/70">Write your own page, see it live and share it with the swarm.</p>
          </div>
          <Button asChild className="gap-1"><Link to="/sites/edit?new"><Plus className="h-4 w-4" /> Create page</Link></Button>
        </section>
        {!query && failed && <p role="alert" className="text-sm text-destructive">Sites can't be read from this device right now. Reload the page to try again.</p>}
        {!query && canUseMemberFeatures(user) && (
          <ActiveHotBoxShares
            heading="HotBox Shares"
            empty={<>Let a coding bot work on a page for you: <Link to="/sites/edit" className="text-primary underline-offset-4 hover:underline">open the page in the editor</Link> and press HotBox Share.</>}
          />
        )}
        {!query && lists && (
          <>
            <SiteList
              heading="Your sites"
              sites={lists.mine}
              empty="You haven't published a site yet."
              more={<Link to="/sites/edit" className="text-sm text-primary underline-offset-4 hover:underline">Open your drafts</Link>}
              editable
            />
            <SiteList heading="Pinned" sites={lists.pinned} empty="Pin a site from its menu, and this device keeps it and shares it, even while its author is away." />
            <SiteList heading="Kept on this device" sites={lists.kept} empty="Sites you visit are kept here, so you can open them offline." />
            {lists.blocks.length > 0 && <BlockList blocks={lists.blocks} />}
          </>
        )}
      </main>
    </div>
  );
}

interface SiteListProps {
  heading: string;
  sites: SiteListing[];
  empty: string;
  more?: React.ReactNode;
  editable?: boolean;
}

function SiteList({ heading, sites, empty, more, editable }: SiteListProps) {
  return (
    <section aria-label={heading} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{heading}</h2>
        {more}
      </div>
      {!sites.length ? <p className="text-sm text-foreground/60">{empty}</p> : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {sites.map((site) => (
            <li key={site.address} className="flex items-center gap-2 p-3">
              <Link to={`/sites/${site.address}`} className="min-w-0 flex-1 hover:underline">
                <span className="block truncate text-sm font-medium">{site.title}</span>
                <span className="block truncate text-xs text-foreground/60">swarm://{site.address}</span>
                <SiteStatus address={site.address} />
              </Link>
              {editable && (
                <Button asChild size="sm" variant="ghost" className="gap-1">
                  <Link to={`/sites/edit/${site.address}`} aria-label={`Edit ${site.title}`}><Pencil className="h-4 w-4" /> Edit</Link>
                </Button>
              )}
              <SiteMenu site={site} pinned={!!site.pinned} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function BlockList({ blocks }: { blocks: SiteBlock[] }) {
  return (
    <section aria-label="Blocked" className="space-y-2">
      <h2 className="text-sm font-medium">Blocked</h2>
      <p className="text-sm text-foreground/60">This device doesn't show, keep or share these. Only this device knows the list.</p>
      <ul className="divide-y divide-border rounded-md border border-border">
        {blocks.map(({ kind, id, label }) => (
          <li key={id} className="flex items-center gap-2 p-3">
            <div className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{kind === 'author' ? `All sites by ${label}` : label}</span>
              <span className="block truncate text-xs text-foreground/60">{kind === 'author' ? id : `swarm://${id}`}</span>
            </div>
            <Button type="button" size="sm" variant="outline" aria-label={`Unblock ${label}`} onClick={() => liftBlock(id)}>Unblock</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
