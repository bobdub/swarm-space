/**
 * /sites/:address/:page? — opens a member's site by short name or full address,
 * at its first page or another one. The
 * site itself runs only inside `SiteFrame`; everything around it is ours, and
 * names and titles from the site's record are shown as plain text.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Loader2, Pencil } from "lucide-react";
import { TopNavigationBar } from "@/components/TopNavigationBar";
import { RelatedSites } from "@/components/sites/RelatedSites";
import { HostedPage } from "@/components/hosted/HostedPage";
import { SiteFrame } from "@/components/sites/SiteFrame";
import { SiteLinkPrompt } from "@/components/sites/SiteLinkPrompt";
import { SiteMenu } from "@/components/sites/SiteMenu";
import { SiteStatus } from "@/components/sites/SiteStatus";
import { liftBlock } from "@/components/sites/liftBlock";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useSiteMedia } from "@/hooks/useSiteMedia";
import { arcadePath } from "@/lib/arcade/arcadePath";
import { readListing } from "@/lib/arcade/gameListing";
import { getCurrentUser } from "@/lib/auth";
import { hostOf } from "@/lib/hosted/hostedPage";
import { markSiteView } from "@/lib/sites/openLiveSite";
import { blockOn } from "@/lib/sites/siteBlocks";
import { composeSiteDocument, linkedPage, sitePage } from "@/lib/sites/siteDocument";
import { linkedSite } from "@/lib/sites/siteLinks";
import { parseSiteTarget, siteAddress } from "@/lib/sites/siteRecord";
import { findSites, getSite, isPinned, subscribeSites, type SwarmSite } from "@/lib/sites/siteStore";
import { loadSite, type LoadResult } from "@/lib/sites/siteSync";

type View = LoadResult | { status: "loading" } | { status: "failed" };

const NOTICES = {
  removed: ["This site was taken down", "Its author removed it."],
  missing: ["Nobody online has this site right now", "Check the address. If it is right, this page opens by itself once someone who has the site connects."],
  invalid: ["That isn't a site address", "A site address looks like garden, or garden~ followed by its author's id."],
  failed: ["This site could not be opened", "This device could not read its saved sites."],
} as const;

/** The block on a full address, if there is one. */
const blocked = (address: string) => {
  const target = parseSiteTarget(address);
  return target?.authorId ? blockOn({ name: target.name, authorId: target.authorId }) : null;
};

/** A page whose links were turned down this often is not asking for its reader any more. */
const MAX_REFUSALS = 3;
const PAGE_TURN_MS = 500;
/** A site that turns more pages than this in one visit adds no more steps to Back. */
const MAX_TURNS_IN_BACK = 20;

const who = (site: { authorName: string; authorId: string }) => site.authorName || site.authorId;

export default function SiteView() {
  const { address = "", page = "" } = useParams();
  const suffix = page && `/${page}`;
  const navigate = useNavigate();
  const [view, setView] = useState<View>({ status: "loading" });
  const [newer, setNewer] = useState(false);
  const [pinned, setPinned] = useState(false);
  /** What is on screen now, for a change that comes in before React has caught up. */
  const current = useRef<View>(view);
  const visit = useRef(0);
  const shown = useRef("");
  /** A visit is under way, and whether the known sites changed meanwhile. */
  const busy = useRef(false);
  const changed = useRef(false);

  const show = useCallback((next: View) => {
    current.current = next;
    setView(next);
  }, []);

  /** Offers a newer version without swapping the page under its reader, and closes a site that was taken down or blocked. */
  const followOpen = useCallback(async () => {
    const open = current.current;
    if (open.status !== "ok") return;
    const held = await getSite(open.site.address);
    const gone = !held && !(await findSites(open.site.address)).length;
    if (current.current !== open) return;
    setPinned(isPinned(open.site.address));
    if (gone) {
      const by = blockOn(open.site);
      show(by ? { status: "blocked", by } : { status: "removed" });
    } else setNewer(!!held && held.head.proof.signature !== open.site.head.proof.signature);
  }, [show]);

  const open = useCallback(async () => {
    const mine = ++visit.current;
    setNewer(false);
    busy.current = true;
    let result: View;
    do {
      changed.current = false;
      try { result = await loadSite(address); } catch { result = { status: "failed" }; }
      if (mine !== visit.current) return;
    } while (result.status === "missing" && changed.current && (await findSites(address)).length);
    busy.current = false;
    setPinned(result.status === "ok" && isPinned(result.site.address));
    shown.current = result.status === "ok" ? result.site.address : "";
    show(result);
    // It may have changed while it was being read.
    void followOpen().catch(() => { /* asked again on the next change */ });
    // The full address is the one to copy and share: a short name may belong to several people.
    if (result.status === "ok" && !page && readListing(result.site.content)) navigate(arcadePath(result.site.address), { replace: true });
    else if (result.status === "ok" && result.site.address !== address) navigate(`/sites/${result.site.address}${suffix}`, { replace: true });
  }, [address, page, suffix, navigate, show, followOpen]);

  useEffect(() => {
    // Already open: only the address was written out in full.
    if (shown.current !== address) {
      show({ status: "loading" });
      void open();
    }
  }, [address, open, show]);
  useEffect(() => () => { visit.current++; shown.current = ""; }, []);

  useEffect(() => subscribeSites(() => {
    changed.current = true;
    if (busy.current) return;
    void (async () => {
      if (current.current.status === "ok") await followOpen();
      else if (current.current.status === "blocked") { if (blocked(address) !== current.current.by) await open(); }
      else if (["missing", "removed"].includes(current.current.status) && (await findSites(address)).length) await open();
    })().catch(() => { /* read again on the next change */ });
  }), [address, open, followOpen]);

  return (
    <div className="flex h-dvh flex-col">
      <TopNavigationBar />
      {view.status === "ok" ? (
        <OpenSite key={view.site.address} site={view.site} path={page.toLowerCase()} newer={newer} pinned={pinned} onRefresh={() => void open()} />
      ) : (
        <main className="mx-auto w-full max-w-xl flex-1 overflow-y-auto px-4 py-8">
          <Closed view={view} address={address} suffix={suffix} onRetry={() => { show({ status: "loading" }); void open(); }} />
        </main>
      )}
    </div>
  );
}

function OpenSite({ site, path, newer, pinned, onRefresh }: { site: SwarmSite; path: string; newer: boolean; pinned: boolean; onRefresh: () => void }) {
  const { content } = site;
  const { urls, missing, more, showMore } = useSiteMedia(content.media);
  const page = useMemo(() => sitePage(content, path), [content, path]);
  const html = useMemo(() => page && urls && composeSiteDocument(page, urls), [page, urls]);
  const navigate = useNavigate();
  /** The address behind the link the page wants to open. */
  const [link, setLink] = useState<string | null>(null);
  const refusals = useRef(0);
  /** The member lets links turn the pages of this site, for as long as it is open. */
  const mayTurn = useRef(false);
  const turned = useRef({ at: 0, times: 0 });
  const pageAddress = (next: string) => `${site.address}${next && `/${next}`}`;
  const isHere = (address: string) => address.split("/")[0] === site.address;
  const visit = (address: string) => {
    setLink(null);
    if (isHere(address)) mayTurn.current = true;
    navigate(`/sites/${address}`);
  };
  const followLink = (href: string, agreed: boolean) => {
    const address = linkedSite(href);
    const next = address && isHere(address) ? address.split("/")[1] ?? "" : linkedPage(content, href);
    if (next === path) return;
    const target = next === null ? address : pageAddress(next);
    if (!target) return;
    if (agreed) visit(target);
    else if (next !== null && mayTurn.current) {
      // A script may claim clicks without end.
      if (performance.now() - turned.current.at < PAGE_TURN_MS) return;
      turned.current = { at: performance.now(), times: turned.current.times + 1 };
      navigate(`/sites/${target}`, { replace: turned.current.times > MAX_TURNS_IN_BACK });
    } else if (refusals.current < MAX_REFUSALS) setLink(target);
  };
  const own = site.authorId === getCurrentUser()?.id;
  useEffect(() => markSiteView(site.address), [site.address]);
  // Its author has just published this version and expects to see it; other readers choose when.
  const follow = own && newer;
  useEffect(() => {
    if (follow) onRefresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each newer version
  }, [follow]);
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5">
        <Button asChild variant="ghost" size="icon" className="h-9 w-9 shrink-0">
          <Link to="/sites" aria-label="All sites"><ArrowLeft className="h-4 w-4" /></Link>
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-medium">{page?.title ?? content.title}</h1>
          <p className="truncate text-xs text-muted-foreground" title={`swarm://${site.address}`}>
            swarm://{site.name}{path && `/${path}`} by {who(site)}
          </p>
        </div>
        {content.pages && (
          <select
            aria-label="Pages of this site"
            value={page ? path : "-"}
            onChange={(event) => navigate(`/sites/${pageAddress(event.target.value)}`)}
            className="h-9 min-w-0 max-w-[8rem] shrink rounded-md border border-border bg-background px-2 text-sm sm:max-w-[14rem]"
          >
            {!page && <option value="-" disabled>Pages</option>}
            <option value="">{content.title}</option>
            {content.pages.map((each) => <option key={each.path} value={each.path}>{each.title}</option>)}
          </select>
        )}
        {more ? (
          <Button size="sm" variant="secondary" onClick={showMore}>Show pictures</Button>
        ) : missing > 0 && (
          <span className="shrink-0 text-xs text-muted-foreground" title="Nobody online has given this device these files yet. They are fetched when someone who has them connects.">
            {missing} {missing === 1 ? "file" : "files"} missing
          </span>
        )}
        {newer ? (
          <Button size="sm" variant="secondary" onClick={onRefresh}>Show new version</Button>
        ) : <SiteStatus address={site.address} />}
        <RelatedSites address={site.address} />
        {own && (
          <Button asChild size="sm" variant="ghost">
            <Link to={`/sites/edit/${site.address}`}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Link>
          </Button>
        )}
        <SiteMenu site={{ ...site, title: site.content.title }} pinned={pinned} />
      </div>
      {link && <SiteLinkPrompt key={link} address={link} here={isHere(link)} onOpen={() => visit(link)} onStay={() => { refusals.current += 1; setLink(null); }} />}
      <main className="min-h-0 flex-1">
        {hostOf(content) ? <HostedPage site={site} onLink={followLink} /> : html ? <SiteFrame document={html} title={page?.title ?? content.title} onLink={followLink} /> : !page && (
          <div className="mx-auto max-w-xl px-4 py-8">
            <Card className="space-y-3 p-5">
              <h2 className="text-lg font-semibold">This site has no page called {path}</h2>
              <Button asChild size="sm"><Link to={`/sites/${site.address}`}>Open its first page</Link></Button>
            </Card>
          </div>
        )}
      </main>
    </>
  );
}

function Closed({ view, address, suffix, onRetry }: { view: Exclude<View, { status: "ok" }>; address: string; suffix: string; onRetry: () => void }) {
  const target = parseSiteTarget(address);
  if (view.status === "loading") {
    return (
      <p role="status" className="flex items-center justify-center gap-2 py-12 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Looking for this site…
      </p>
    );
  }
  if (view.status === "choose") {
    return (
      <Card className="space-y-3 p-5">
        <h1 className="text-lg font-semibold">Which site?</h1>
        <p className="text-sm text-muted-foreground">More than one person uses this short address. Names are chosen by their authors; the id at the end of the address can't be copied.</p>
        <ul className="space-y-2">
          {view.sites.map((site) => (
            <li key={site.address}>
              <Link to={`/sites/${site.address}${suffix}`} className="block rounded-md border border-border p-3 hover:bg-accent">
                <span className="block truncate font-medium">{site.title}</span>
                <span className="block truncate text-sm text-muted-foreground">by {who(site)}</span>
                <span className="block break-all text-xs text-muted-foreground">swarm://{site.address}{suffix}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    );
  }
  if (view.status === "blocked" && target?.authorId) {
    const byAuthor = view.by === "author";
    const id = byAuthor ? target.authorId : siteAddress({ name: target.name, authorId: target.authorId });
    return (
      <Card className="space-y-3 p-5">
        <h1 className="text-lg font-semibold">{byAuthor ? "You blocked this author" : "You blocked this site"}</h1>
        <p className="text-sm text-muted-foreground">
          This device doesn't show, keep or share {byAuthor ? "any of their sites" : "it"}. {byAuthor ? "Unblock them, and their sites come" : "Unblock it, and it comes"} back from peers who have {byAuthor ? "them" : "it"}.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => liftBlock(id)}>Unblock</Button>
          <Button asChild size="sm" variant="outline"><Link to="/sites">All sites</Link></Button>
        </div>
      </Card>
    );
  }
  if (view.status === "blocked") return null;
  const [title, text] = NOTICES[view.status];
  return (
    <Card className="space-y-3 p-5">
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="text-sm text-muted-foreground">{text}</p>
      <div className="flex flex-wrap gap-2">
        {(view.status === "missing" || view.status === "failed") && <Button size="sm" onClick={onRetry}>Try again</Button>}
        {view.status === "missing" && target && (
          <Button asChild size="sm" variant="outline"><Link to={`/sites?q=${encodeURIComponent(target.name.replace(/-/g, " "))}`}>Search for it</Link></Button>
        )}
        <Button asChild size="sm" variant="outline"><Link to="/sites">All sites</Link></Button>
      </div>
    </Card>
  );
}
