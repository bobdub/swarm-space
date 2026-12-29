import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Copy, Loader2, Plus, Trash2, Upload } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { PageTypeChoice } from '@/components/hosted/PageTypeChoice';
import { PageVaultPanel } from '@/components/hosted/PageVaultPanel';
import { HotBoxButton } from '@/components/hotbox/HotBoxButton';
import { SiteFiles } from '@/components/sites/editor/SiteFiles';
import { SitePages } from '@/components/sites/editor/SitePages';
import { SitePreview } from '@/components/sites/editor/SitePreview';
import { SiteStatus } from '@/components/sites/SiteStatus';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useSiteDrafts } from '@/hooks/useSiteDrafts';
import { useSiteMedia } from '@/hooks/useSiteMedia';
import { HOSTED_EXAMPLE, hostedNotice, hostOf, rulesProblem } from '@/lib/hosted/hostedPage';
import { changeHosted, getHosted, publishHosted } from '@/lib/hosted/hostedStore';
import { vaultHoldsTokens } from '@/lib/hosted/pageVault';
import { loadOrCreateNodeId } from '@/lib/p2p/nodeIdentity';
import { guestSignupHref } from '@/lib/preview/guestAccess';
import { openLiveSite } from '@/lib/sites/openLiveSite';
import {
  SITE_MAX_BYTES, SITE_TITLE_MAX, loadsFromInternet, normalizeSiteAddress, siteAddressProblem, siteBytes,
  showsNothing, siteContentProblem, suggestSiteAddress, titleInHtml, type SiteContent, type SitePage,
} from '@/lib/sites/siteDocument';
import type { SiteDraft } from '@/lib/sites/siteDrafts';
import { contentText } from '@/lib/sites/siteRecord';
import { listMySites, publishSite, removeSite, subscribeSites, type SwarmSite } from '@/lib/sites/siteStore';
import { cn } from '@/lib/utils';

const PARTS = [
  { part: 'html', label: 'HTML', hint: 'Write HTML, or paste a whole page here' },
  { part: 'css', label: 'CSS', hint: 'h1 { color: rebeccapurple; }' },
  { part: 'js', label: 'JavaScript', hint: "document.querySelector('h1').onclick = () => { … }" },
] as const;

const EXAMPLE: SiteContent = {
  title: 'My first site',
  html: '<meta name="description" content="My first page on the swarm.">\n<main>\n  <h1>Hello, swarm!</h1>\n  <p>This page is shared by the people who visit it.</p>\n  <button>Say hi</button>\n</main>',
  css: 'body {\n  margin: 0;\n  min-height: 100vh;\n  display: grid;\n  place-items: center;\n  font-family: system-ui, sans-serif;\n  color: #fff;\n  background: linear-gradient(135deg, #3b1d8f, #0b7285);\n}\n\nmain {\n  text-align: center;\n  padding: 2rem;\n}\n\nbutton {\n  padding: 0.7rem 1.4rem;\n  border: 0;\n  border-radius: 999px;\n  font: inherit;\n  cursor: pointer;\n}',
  js: "let count = 0;\nconst button = document.querySelector('button');\nbutton.onclick = () => {\n  count += 1;\n  button.textContent = `Hi! (${count})`;\n};",
};

const blankDraft = (): SiteDraft => ({
  id: crypto.randomUUID(), name: '', content: { title: '', html: '', css: '', js: '' }, updatedAt: Date.now(), changed: false,
});

const liveHostOf = (sites: SwarmSite[], draft: SiteDraft) => {
  const site = sites.find((s) => s.address === draft.published?.address);
  return site && hostOf(site.content);
};

const publishedAs = ({ address, updatedAt }: SwarmSite) => ({ address, updatedAt });

const draftOf = (site: SwarmSite): SiteDraft => ({
  id: crypto.randomUUID(),
  name: site.name,
  content: site.content,
  updatedAt: Date.now(),
  published: publishedAs(site),
  changed: false,
});

const thisDevice = () => `peer-${loadOrCreateNodeId()}`;

/**
 * A hosted page as this device can edit it. What is published says only where
 * it runs, so on another device its code has to be brought along by hand.
 */
async function hostedDraftOf(site: SwarmSite): Promise<SiteDraft> {
  const row = await getHosted(site.address, site.authorId);
  const { title } = site.content;
  return { ...draftOf(site), content: row?.view ?? { title, html: '', css: '', js: '' }, hosted: { rules: row?.rules ?? '' }, changed: !row };
}

/** The one draft of a published site to go on with: one with changes in it before a mere copy. */
const draftFor = (address: string, drafts: SiteDraft[]) => {
  const same = drafts.filter((d) => d.published?.address === address);
  return same.find((d) => d.changed) ?? same[0];
};

/** Two devices that each opened a published site made a draft of it apiece. An unchanged one beside another only repeats it. */
const withoutRepeats = (drafts: SiteDraft[], openId: string) => drafts.filter((d) => {
  if (!d.published || d.changed || d.id === openId) return true;
  const { address } = d.published;
  return draftFor(address, drafts) === d && !drafts.some((other) => other.id === openId && other.published?.address === address);
});

const isEmpty = ({ content: { title, html, css, js, pages, media }, hosted }: SiteDraft) =>
  ![title, html, css, js, hosted?.rules ?? ''].some((part) => part.trim()) && !pages?.length && !media?.length;
const sameContent = (a: SiteContent, b: SiteContent) => contentText(a) === contentText(b);

interface SiteWorkspaceProps {
  account: string;
  /** Signed in with an account, so allowed to publish. */
  member: boolean;
  /** A published site to open first: its full address or its short name. */
  address?: string;
  /** Start with a new site rather than the last draft. */
  startNew?: boolean;
}

/** The author's sites and the editor for the one that is open. Mount it once per account. */
export function SiteWorkspace({ account, member, address, startNew }: SiteWorkspaceProps) {
  const { drafts, loadFailed, status, update, remove } = useSiteDrafts(account);
  const [sites, setSites] = useState<SwarmSite[] | null>(member ? null : []);
  /** The new site on screen, until its first edit makes it a draft. */
  const [blank, setBlank] = useState(blankDraft);
  const [openId, setOpenId] = useState(blank.id);
  const [notFound, setNotFound] = useState(false);
  /** Which site to show first has been settled. */
  const [started, setStarted] = useState(false);

  useEffect(() => {
    if (!member) return;
    let live = true;
    const load = () => listMySites().then(
      (mine) => { if (live) setSites(mine); },
      (error) => {
        console.warn('[Sites] published sites could not be read', error);
        if (live) setSites((known) => known ?? []);
      },
    );
    void load();
    const stop = subscribeSites(() => void load());
    return () => { live = false; stop(); };
  }, [member]);

  /** Open a published site: in the draft it already has, or in a new one. */
  const openSite = useCallback((site: SwarmSite, known: SiteDraft[]) => {
    const existing = draftFor(site.address, known);
    const show = (draft: SiteDraft) => {
      if (!existing) update(draft, (d) => d);
      setOpenId(draft.id);
    };
    if (existing || !hostOf(site.content)) show(existing ?? draftOf(site));
    else hostedDraftOf(site).then(show, (error) => console.warn('[Sites] a hosted page could not be read', error));
  }, [update]);

  useEffect(() => {
    if (started || !drafts || !sites) return;
    setStarted(true);
    if (address) {
      const wanted = normalizeSiteAddress(address);
      const site = sites.find((s) => s.address === wanted || s.name === wanted);
      if (site) { openSite(site, drafts); return; }
      setNotFound(true);
      return;
    }
    if (drafts.length && !startNew) setOpenId(drafts[0].id);
  }, [address, drafts, openSite, sites, startNew, started]);

  const lostOpen = started && !!drafts && openId !== blank.id && !drafts.some((d) => d.id === openId);
  useEffect(() => {
    if (!lostOpen) return;
    const next = blankDraft();
    setBlank(next);
    setOpenId(next.id);
    toast('The page you had open was deleted on another of your devices.');
  }, [lostOpen]);

  if (loadFailed) {
    return <p role="alert" className="text-sm text-destructive">Site drafts can't be opened in this browser. Private windows often block saving.</p>;
  }
  if (!drafts || !sites || !started) return <p role="status" className="text-sm text-foreground/60">Opening your sites…</p>;

  /** A site taken down from another device is a plain draft again. */
  const isLive = (d: SiteDraft) => sites.some((s) => s.address === d.published?.address);
  const stored = drafts.find((d) => d.id === openId) ?? blank;
  const draft = isLive(stored) ? stored : { ...stored, published: undefined };
  const undrafted = sites.filter((s) => !drafts.some((d) => d.published?.address === s.address));

  const kept = drafts.some((d) => d.id === draft.id);

  const openNew = () => {
    const next = blankDraft();
    setBlank(next);
    setOpenId(next.id);
  };

  const tab = (key: string, label: string, note: string, open: boolean, onClick: () => void) => (
    <li key={key} className="min-w-0 max-w-full">
      <button
        type="button"
        aria-pressed={open}
        onClick={onClick}
        className={cn(
          'max-w-[16rem] truncate rounded-md border px-3 py-1.5 text-sm',
          open ? 'border-primary/50 bg-primary/15 text-foreground' : 'border-border text-foreground/70 hover:text-foreground',
        )}
      >
        {label}<span className="text-foreground/50"> · {note}</span>
      </button>
    </li>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2">
        <ul aria-label="Your sites" className="flex max-h-24 min-w-0 flex-1 flex-wrap gap-2 overflow-y-auto">
          {withoutRepeats(drafts, openId).map((d) => tab(
            d.id,
            d.content.title.trim() || d.name || 'Untitled site',
            !isLive(d) ? 'draft' : d.changed ? 'unpublished changes' : 'published',
            d.id === draft.id,
            () => setOpenId(d.id),
          ))}
          {undrafted.map((s) => tab(s.address, s.content.title, 'published', false, () => openSite(s, drafts)))}
          {!drafts.length && !undrafted.length && (
            <li className="py-1.5 text-sm text-foreground/60">Your sites will be listed here.</li>
          )}
        </ul>
        <Button type="button" size="sm" variant="outline" className="shrink-0 gap-1" onClick={openNew}>
          <Plus className="h-4 w-4" /> New site
        </Button>
      </div>
      {notFound && <p role="alert" className="text-sm text-foreground/70">That address isn't one of your published sites, so it can't be edited here.</p>}
      <Editor
        key={draft.id}
        draft={draft}
        kept={kept}
        member={member}
        saveStatus={status}
        newer={sites.find((s) => draft.published?.address === s.address && s.updatedAt > draft.published.updatedAt)}
        liveHost={liveHostOf(sites, draft)}
        onChange={(next) => update(draft, next)}
        // Only a page not kept yet: a kept one may hold a bot's save that isn't on screen.
        onKeep={() => { if (!kept) update(draft, (d) => d); }}
        onPublished={(site) => setSites((known) => [...(known ?? []).filter((s) => s.address !== site.address), site])}
        onDelete={() => { remove(draft.id); openNew(); }}
      />
    </div>
  );
}

interface EditorProps {
  draft: SiteDraft;
  /** Among the saved drafts, unlike a new page nobody has touched. */
  kept: boolean;
  member: boolean;
  saveStatus: string;
  /** This site as published later from another device. */
  newer?: SwarmSite;
  /** The device the live version of this page names as its host. */
  liveHost?: string | null;
  onChange: (change: (draft: SiteDraft) => SiteDraft) => void;
  /** Save a new page as a draft before anything is in it. */
  onKeep: () => void;
  onPublished: (site: SwarmSite) => void;
  onDelete: () => void;
}

function Editor({ draft, kept, member, saveStatus, newer, liveHost, onChange, onKeep, onPublished, onDelete }: EditorProps) {
  const id = useId();
  const navigate = useNavigate();
  const [problem, setProblem] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { published, hosted } = draft;
  /** A hosted page has no further pages or files. The draft keeps them, for when it is an ordinary site again. */
  const content = useMemo<SiteContent>(() => {
    const { title, html, css, js } = draft.content;
    return hosted ? { title, html, css, js } : draft.content;
  }, [draft.content, hosted]);
  /** The page open here, by its place after the first one. */
  const [pageAt, setPageAt] = useState<number | null>(null);
  const page = pageAt === null ? undefined : content.pages?.[pageAt];
  /** The open page, as a site of its own. */
  const shown = useMemo(
    () => (page ? { ...content, title: page.title, html: page.html } : content),
    [content, page],
  );
  const { urls } = useSiteMedia(content.media, true);
  /** It runs on another of the author's devices, and publishing here would move it. */
  const elsewhere = !!hosted && !!published && !!liveHost && liveHost !== thisDevice();
  /** The last title taken from the HTML, kept while its tag there is empty or half typed. */
  const titleFromHtml = useRef('');

  const change = (patch: Partial<SiteDraft>) => {
    setProblem('');
    onChange((now) => ({ ...now, ...patch, updatedAt: Date.now() }));
  };
  const edit = (patch: Partial<SiteContent>) => change({ content: { ...draft.content, ...patch }, changed: true });

  const editPage = (patch: Partial<SitePage>) =>
    edit({ pages: content.pages?.map((each, i) => (i === pageAt ? { ...each, ...patch } : each)) });

  const setTitle = (title: string, html = content.html) => {
    // The address follows the title until the author writes their own.
    const follows = !published && draft.name === suggestSiteAddress(content.title);
    change({ content: { ...draft.content, title, html }, changed: true, ...(follows && { name: suggestSiteAddress(title) }) });
  };

  const setHtml = (html: string) => {
    // A page's own <title> fills the title box until the author writes another there.
    const follows = !content.title.trim() || [titleFromHtml.current, titleInHtml(content.html)].includes(content.title);
    const title = (follows && titleInHtml(html)) || content.title;
    if (follows) titleFromHtml.current = title;
    setTitle(title, html);
  };

  /** `updatedAt` counts as an edit of the author's between their devices, so a version taken unasked is no newer than its publishing. */
  const takeNewer = (site: SwarmSite, updatedAt = Date.now()) => onChange((now) => (hostOf(site.content)
    // Its code stayed on the device that published it, so what is here is all there is to edit.
    ? { ...now, hosted: now.hosted ?? { rules: '' }, changed: true, updatedAt, published: publishedAs(site) }
    : { ...now, content: site.content, hosted: undefined, changed: false, updatedAt, published: publishedAs(site) }));
  // Nothing of the author's own to lose: just show the newer one.
  const quietly = newer && !draft.changed && !publishing ? newer : undefined;
  useEffect(() => {
    if (quietly) takeNewer(quietly, quietly.updatedAt);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each newer version
  }, [quietly]);

  /** The published page, in this same tab: the editor's draft is saved and one step back. */
  const showLive = (site: SwarmSite) => {
    openLiveSite(site).then(
      (shown) => { if (!shown) navigate(`/sites/${site.address}`); },
      (error) => {
        console.warn('[Sites] the published page could not be opened', error);
        toast.error("Your page is published, but it couldn't be opened here. Use View site.");
      },
    );
  };

  const publish = async () => {
    const name = normalizeSiteAddress(draft.name);
    const wrong = siteContentProblem(content) ?? siteAddressProblem(name) ?? (hosted ? rulesProblem(hosted.rules) : null);
    setProblem(wrong ?? '');
    if (wrong) return;
    setPublishing(true);
    try {
      if (!hosted && published && liveHost && await vaultHoldsTokens(published.address)) {
        setProblem('This page still has tokens in its Page Vault. Choose “I host and send the code”, take them back, then try again.');
        return;
      }
      const result = await publishSite({ address: name, content: hosted ? hostedNotice(content, thisDevice()) : content });
      if (!result.ok) { setProblem(result.message); return; }
      const { site } = result;
      if (hosted) await publishHosted({ address: site.address, owner: site.authorId, view: content, rules: hosted.rules });
      else if (liveHost) await changeHosted(site.address, () => undefined);
      onPublished(site);
      onChange((now) => ({
        ...now, name, changed: !sameContent(now.content, draft.content) || now.hosted?.rules !== hosted?.rules, published: publishedAs(site),
        // Later than what another device makes of the same version by itself.
        updatedAt: Math.max(Date.now(), site.updatedAt + 1),
      }));
      toast.success(published ? 'Your changes are published' : 'Your site is published', {
        description: `swarm://${site.address}`,
        action: { label: 'Open page', onClick: () => showLive(site) },
      });
    } catch (error) {
      console.warn('[Sites] publishing failed', error);
      setProblem("Your site couldn't be published. Your draft is safe, so try again.");
    } finally {
      setPublishing(false);
    }
  };

  const takeDown = async () => {
    setConfirming(false);
    if (!published) { onDelete(); return; }
    try {
      if (liveHost && await vaultHoldsTokens(published.address)) {
        setProblem('This page still has tokens in its Page Vault. Take them back first.');
        return;
      }
      const result = await removeSite(published.address);
      if (!result.ok) { setProblem(result.message); return; }
      if (liveHost) await changeHosted(published.address, () => undefined);
      change({ published: undefined, changed: false });
      toast.success('Your site has been taken down. The draft is still here.');
    } catch (error) {
      console.warn('[Sites] taking down failed', error);
      setProblem("Your site couldn't be taken down. Try again.");
    }
  };

  const copyAddress = async () => {
    if (!published) return;
    try {
      await navigator.clipboard.writeText(`swarm://${published.address}`);
      toast.success('Address copied');
    } catch {
      toast.error("The address couldn't be copied");
    }
  };

  const bytes = siteBytes(content);
  return (
    <div className="space-y-4">
      <PageTypeChoice
        type={hosted ? 'hosted' : 'distributed'}
        wasPublic={!!published && liveHost === null}
        onChange={(type) => change({ hosted: type === 'hosted' ? { rules: hosted?.rules ?? '' } : undefined, changed: true })}
      />
      {elsewhere && (
        <p role="status" className="rounded-md border border-border p-3 text-sm">
          This page runs on another of your devices. Publishing from here moves it to this device.
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${id}-title`}>Title</Label>
          <Input id={`${id}-title`} value={content.title} maxLength={SITE_TITLE_MAX} placeholder="My site" onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-address`}>Address</Label>
          <div className="flex items-center gap-2">
            <span aria-hidden className="text-sm text-foreground/60">swarm://</span>
            <Input
              id={`${id}-address`}
              value={published ? published.address : draft.name}
              readOnly={!!published}
              placeholder="my-site"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="min-w-0 read-only:text-foreground/70"
              onChange={(e) => change({ name: e.target.value })}
            />
            {published && (
              <Button type="button" size="icon" variant="outline" className="shrink-0" aria-label="Copy address" onClick={() => void copyAddress()}>
                <Copy className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
      </div>

      {newer && draft.changed && !publishing && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-border p-3 text-sm">
          <span className="min-w-0 flex-1">You published a newer version from another device. Publishing this draft will replace it.</span>
          <Button type="button" size="sm" variant="outline" onClick={() => takeNewer(newer)}>Use the newer version</Button>
        </div>
      )}

      {!hosted && <SitePages content={content} open={page ? pageAt : null} onOpen={setPageAt} onChange={(pages) => edit({ pages })} />}
      {page && (
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor={`${id}-page-title`}>Page title</Label>
            <Input id={`${id}-page-title`} value={page.title} maxLength={SITE_TITLE_MAX} onChange={(e) => editPage({ title: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-page-path`}>Page address</Label>
            <div className="flex items-center gap-2">
              <span aria-hidden className="text-sm text-foreground/60">/</span>
              <Input
                id={`${id}-page-path`}
                value={page.path}
                maxLength={40}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                onChange={(e) => editPage({ path: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-') })}
              />
            </div>
          </div>
          <p className="text-xs text-foreground/60 md:col-span-2">
            Link to it from another page with &lt;a href="/{page.path}"&gt;. The CSS and JavaScript are used on every page.
          </p>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Tabs defaultValue="html" className="flex min-w-0 flex-col gap-2 lg:h-[52dvh]">
          <div className="flex items-center justify-between gap-2">
            <TabsList className="h-9">
              {PARTS.map(({ part, label }) => <TabsTrigger key={part} value={part}>{label}</TabsTrigger>)}
              {hosted && <TabsTrigger value="rules">Rules</TabsTrigger>}
            </TabsList>
            {isEmpty(draft) && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  const example = hosted ? HOSTED_EXAMPLE.view : EXAMPLE;
                  change({
                    content: example, changed: true, name: draft.name || suggestSiteAddress(example.title),
                    ...(hosted && { hosted: { rules: HOSTED_EXAMPLE.rules } }),
                  });
                }}
              >
                Start from an example
              </Button>
            )}
          </div>
          {PARTS.map(({ part, label, hint }) => (
            <TabsContent key={part} value={part} className="mt-0 min-h-0 flex-1">
              <Textarea
                aria-label={label}
                placeholder={hint}
                value={part === 'html' ? shown.html : content[part]}
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                wrap="off"
                className="h-[40dvh] resize-none font-mono text-[13px] leading-relaxed lg:h-full"
                onChange={(e) => (part === 'html' ? (page ? editPage({ html: e.target.value }) : setHtml(e.target.value)) : edit({ [part]: e.target.value }))}
              />
            </TabsContent>
          ))}
          {hosted && (
            <TabsContent value="rules" className="mt-0 flex min-h-0 flex-1 flex-col gap-1">
              <p className="text-xs text-foreground/70">
                Runs only on your device: <code>start({'{ random }'})</code> and <code>play({'{ state, input, random }'})</code> return <code>{'{ state, show, win, over }'}</code>.
                Visitors get only <code>show</code>. Keep secrets and win checks here, never in the other tabs.
              </p>
              <Textarea
                aria-label="Rules"
                placeholder="function start({ random }) { return { state: {}, show: {} }; }"
                value={hosted.rules}
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                wrap="off"
                className="h-[40dvh] min-h-0 resize-none font-mono text-[13px] leading-relaxed lg:h-auto lg:flex-1"
                onChange={(e) => change({ hosted: { rules: e.target.value }, changed: true })}
              />
            </TabsContent>
          )}
        </Tabs>
        <div className="h-[55dvh] min-w-0 lg:h-[52dvh]">
          <SitePreview draftId={draft.id} content={shown} media={urls} rules={hosted?.rules} />
        </div>
      </div>

      {!hosted && (
        <SiteFiles
          media={content.media ?? []}
          urls={urls}
          onAdd={(files) => onChange((now) => ({
            ...now, content: { ...now.content, media: [...(now.content.media ?? []), ...files] }, changed: true, updatedAt: Date.now(),
          }))}
          onRemove={(name) => edit({ media: content.media?.filter((file) => file.name !== name) })}
        />
      )}

      {showsNothing(shown) && (
        <p role="status" className="rounded-md border border-border p-3 text-sm">
          This page has no text or pictures of its own yet, so visitors see its title at most. Add something to the HTML, such as &lt;p&gt;Hello World&lt;/p&gt;.
        </p>
      )}
      {loadsFromInternet(shown) && (
        <p role="status" className="rounded-md border border-border p-3 text-sm">
          This page tries to load something from the internet, and sites can't. Paste scripts and styles into their tabs, and add pictures under Files.
        </p>
      )}
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className={cn('text-sm', saveStatus === 'failed' || bytes > SITE_MAX_BYTES ? 'text-destructive' : 'text-foreground/60')}>
          {Math.ceil(bytes / 1024)} of {SITE_MAX_BYTES / 1024} KB
          {saveStatus === 'saving' ? ' · Saving…' : saveStatus === 'saved' ? ' · Draft saved on this device' : saveStatus === 'failed' ? " · Couldn't save the last change on this device" : ''}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {confirming ? (
            <>
              <span className="text-sm">{published ? 'Take this site down for everyone?' : 'Delete this draft?'}</span>
              <Button type="button" size="sm" variant="destructive" onClick={() => void takeDown()}>{published ? 'Take down' : 'Delete'}</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(false)}>Keep</Button>
            </>
          ) : (published || kept) && (
            <Button type="button" size="sm" variant="ghost" className="gap-1" disabled={publishing} onClick={() => setConfirming(true)}>
              <Trash2 className="h-4 w-4" /> {published ? 'Take down' : 'Delete draft'}
            </Button>
          )}
          {member && <HotBoxButton draftId={draft.id} onCreate={onKeep} />}
          {published && <SiteStatus address={published.address} />}
          {published && (
            <Button asChild size="sm" variant="outline"><Link to={`/sites/${published.address}`}>View site</Link></Button>
          )}
          {member ? (
            <Button type="button" className="gap-2" disabled={publishing || (!!published && !draft.changed && !elsewhere)} onClick={() => void publish()}>
              {publishing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {publishing ? 'Publishing…' : !published ? 'Publish' : draft.changed ? 'Publish changes' : elsewhere ? 'Publish here' : 'Published'}
            </Button>
          ) : (
            <Button asChild>
              <Link to={guestSignupHref(`/sites/edit?draft=${draft.id}`)}>Create an account to publish</Link>
            </Button>
          )}
        </div>
      </div>

      {hosted && published && <PageVaultPanel key={published.address} address={published.address} />}
      {hosted && !published && <p className="text-sm text-foreground/70">Publish this page to give it a Page Vault with rewards for your players.</p>}

      <p className="text-xs text-foreground/60">
        {hosted
          ? 'This page plays only while SWARM is open and online on this device, signed in to your account. Its rules are kept only on your own devices. '
          : "Published sites are public, and other people's devices keep copies. "}
        A site runs shut off from everything else: it can't load anything from the internet, save data on a visitor's device, open pop-ups or
        send forms. Links work to a #section, {!hosted && 'to another page of the site by its short address, '}and to other sites as swarm:// links.
      </p>
    </div>
  );
}
