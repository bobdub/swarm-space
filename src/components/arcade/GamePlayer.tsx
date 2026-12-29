import { useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { HostedPage } from '@/components/hosted/HostedPage';
import { SiteFrame } from '@/components/sites/SiteFrame';
import { useSiteMedia } from '@/hooks/useSiteMedia';
import { withTouchPad } from '@/lib/arcade/touchPad';
import { hostOf } from '@/lib/hosted/hostedPage';
import { composeSiteDocument, linkedPage, sitePage } from '@/lib/sites/siteDocument';
import type { SwarmSite } from '@/lib/sites/siteStore';
import { loadSite, type LoadResult } from '@/lib/sites/siteSync';
import { ArcadeDialog } from './ArcadeDialog';

const Line = ({ children }: { children: string }) => <p role="status" className="p-8 text-center text-sm text-foreground/70">{children}</p>;

/** One game over the whole screen, cut off from the app and the network like any site. */
export function GamePlayer({ title, html, onClose, frame, ownPad, children }: {
  title: string;
  /** The game's page, null until it is here, and empty once it may not be opened again. */
  html: string | null;
  onClose: () => void;
  frame?: Pick<ComponentProps<typeof SiteFrame>, 'hosted' | 'onClosed'>;
  /** The game draws its own touch controls, as the house's do. A member's game is given ours. */
  ownPad?: boolean;
  /** What stands over the game. */
  children?: ReactNode;
}) {
  const page = useMemo(() => (html && !ownPad ? withTouchPad(html) : html), [html, ownPad]);
  return (
    <ArcadeDialog full title={title} closeLabel="Leave game" onClose={onClose}>
      {page === null ? <Line>Starting the game…</Line> : page && <SiteFrame document={page} title={title} {...frame} />}
      {children}
    </ArcadeDialog>
  );
}

/** A game or a demo that is one of its author's published pages. */
export function PagePlayer({ title, address, onClose }: { title: string; address: string; onClose: () => void }) {
  const [view, setView] = useState<LoadResult | { status: 'failed' } | null>(null);
  useEffect(() => {
    let live = true;
    setView(null);
    loadSite(address).then((next) => { if (live) setView(next); }, () => { if (live) setView({ status: 'failed' }); });
    return () => { live = false; };
  }, [address]);
  return (
    <ArcadeDialog full title={title} closeLabel="Leave game" onClose={onClose}>
      {!view ? <Line>Looking for the game…</Line>
        : view.status === 'ok' ? <Page site={view.site} />
          : <Line>{view.status === 'removed' ? 'Its author took this page down.' : view.status === 'blocked' ? 'You blocked this page or its author.' : 'Nobody online has this page right now. Try again later.'}</Line>}
    </ArcadeDialog>
  );
}

function Page({ site }: { site: SwarmSite }) {
  const { content } = site;
  const [path, setPath] = useState('');
  const { urls } = useSiteMedia(content.media);
  const html = useMemo(() => urls && withTouchPad(composeSiteDocument(sitePage(content, path) ?? content, urls)), [content, path, urls]);
  // Its own pages only: a game never leads out of the arcade.
  const follow = (href: string) => { const next = linkedPage(content, href); if (next !== null) setPath(next); };
  if (hostOf(content)) return <HostedPage site={site} onLink={() => { /* a hosted game stays on its page */ }} />;
  return html ? <SiteFrame document={html} title={content.title} onLink={follow} /> : <Line>Starting the game…</Line>;
}
