/**
 * ProjectAppStore — the builder panel's App Store tab, inside a project's
 * Brain: sites and creations made elsewhere, promoted by the project.
 *
 * A link opens in a new browser tab. An embed opens in place, the way the Lab
 * canvas does (`ProjectAppView`). The owner, and whoever the owner allows, add
 * apps; the owner changes who may at any time (`projectAppsStore`).
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ExternalLink, Loader2, Maximize2, Minimize2, ArrowLeft, AppWindow, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { getCurrentUser } from '@/lib/auth';
import { getProject } from '@/lib/projects';
import { useLandOwnerName } from '@/lib/world/landOwnerName';
import { watchProjectApps } from '@/lib/remix/projectAppsBridge';
import {
  MAX_APP_DESCRIPTION, MAX_APP_NAME, MAX_APP_URL,
  APP_SANDBOX, canAddApps, listAppEditors, listProjectApps, projectAppsVersion, removeProjectApp, saveProjectApp,
  setAppEditor, subscribeProjectApps,
  type ProjectApp, type ProjectAppMode,
} from '@/lib/remix/projectAppsStore';
import type { Project } from '@/types';

const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '');

interface ProjectAppStoreProps {
  projectId: string;
  /** The embedded app on screen, by id; the panel widens while one is. */
  openAppId: string | null;
  onOpenApp: (appId: string | null) => void;
}

export function ProjectAppStore({ projectId, openAppId, onOpenApp }: ProjectAppStoreProps) {
  useSyncExternalStore(subscribeProjectApps, projectAppsVersion);
  const [project, setProject] = useState<Project | null>(null);
  const [panel, setPanel] = useState<'list' | 'new' | 'people' | ProjectApp>('list');

  useEffect(() => {
    let live = true;
    const load = () => { void getProject(projectId).then((p) => { if (live) setProject(p); }); };
    load();
    window.addEventListener('p2p-projects-updated', load);
    return () => { live = false; window.removeEventListener('p2p-projects-updated', load); };
  }, [projectId]);
  useEffect(() => watchProjectApps(projectId), [projectId]);

  const me = getCurrentUser()?.id;
  const apps = project ? listProjectApps(projectId, project.owner) : [];
  const open = apps.find((a) => a.appId === openAppId && a.mode === 'embed');
  // The app on screen was removed, or turned into a link.
  useEffect(() => { if (project && openAppId && !open) onOpenApp(null); }, [project, openAppId, open, onOpenApp]);

  if (!project) {
    return <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" /></div>;
  }
  if (open) return <ProjectAppView app={open} onBack={() => onOpenApp(null)} />;

  const isOwner = me === project.owner;
  const mayAdd = canAddApps(projectId, project.owner, me);
  const back = () => setPanel('list');
  if (panel === 'people' && isOwner) return <AppPermissions project={project} onBack={back} />;
  if (panel !== 'list' && panel !== 'people' && mayAdd) {
    return <AppForm project={project} app={panel === 'new' ? undefined : panel} onDone={back} />;
  }

  return (
    <div className="flex flex-col gap-3" data-testid="project-app-store">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12px] text-muted-foreground">Sites and creations from this project's people.</p>
        {mayAdd && (
          <div className="flex flex-wrap gap-1.5">
            {isOwner && (
              <Button type="button" size="sm" variant="outline" className="h-8 gap-1 text-[12px]" onClick={() => setPanel('people')} data-testid="app-store-people">
                <Users className="h-3.5 w-3.5" aria-hidden="true" /> Who can add
              </Button>
            )}
            <Button type="button" size="sm" className="h-8 gap-1 text-[12px]" onClick={() => setPanel('new')} data-testid="app-store-new">
              <Plus className="h-3.5 w-3.5" aria-hidden="true" /> New app
            </Button>
          </div>
        )}
      </div>
      {apps.length === 0 ? (
        <p className="py-6 text-center text-[12px] text-muted-foreground" data-testid="app-store-empty">
          {mayAdd ? 'No apps yet. Add a website or something you made elsewhere.' : 'No apps yet. The project owner chooses who can add them.'}
        </p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,210px),1fr))] gap-2">
          {apps.map((app) => (
            <AppCard
              key={`${app.addedBy}:${app.appId}`}
              project={project}
              app={app}
              canEdit={mayAdd && app.addedBy === me}
              canRemove={isOwner || (mayAdd && app.addedBy === me)}
              onOpen={() => onOpenApp(app.appId)}
              onEdit={() => setPanel(app)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function AppCard({ project, app, canEdit, canRemove, onOpen, onEdit }: {
  project: Project;
  app: ProjectApp;
  canEdit: boolean;
  canRemove: boolean;
  onOpen: () => void;
  onEdit: () => void;
}) {
  const author = useLandOwnerName(app.addedBy);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    const result = await removeProjectApp(project, app);
    if (result.ok === false) { toast.error(result.reason); setBusy(false); setConfirming(false); }
  };
  const openClass = 'inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md bg-primary/15 px-3 text-[12px] font-medium text-primary hover:bg-primary/25';
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-border/50 bg-muted/25 p-2.5" data-testid={`app-card-${app.appId}`}>
      <div className="min-w-0">
        <div className="break-words text-[13px] font-semibold">{app.name}</div>
        <div className="truncate text-[11px] text-muted-foreground" title={app.url}>{hostOf(app.url)}</div>
      </div>
      {app.description && <p className="break-words text-[12px] text-foreground/80">{app.description}</p>}
      <div className="mt-auto text-[11px] text-muted-foreground">Added by {author ?? 'a member'}</div>
      {confirming ? (
        <div className="flex items-center gap-1.5" role="group" aria-label={`Remove ${app.name}?`}>
          <span className="flex-1 text-[12px]">Remove it?</span>
          <Button type="button" size="sm" variant="ghost" className="h-8" disabled={busy} onClick={() => setConfirming(false)}>Keep</Button>
          <Button type="button" size="sm" variant="destructive" className="h-8" disabled={busy} onClick={() => void remove()}>Remove</Button>
        </div>
      ) : (
        <div className="flex items-center gap-1">
          {app.mode === 'link' ? (
            <a href={app.url} target="_blank" rel="noopener noreferrer" className={openClass}>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> Open link
            </a>
          ) : (
            <button type="button" onClick={onOpen} className={openClass}>
              <AppWindow className="h-3.5 w-3.5" aria-hidden="true" /> Open here
            </button>
          )}
          {canEdit && (
            <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Edit ${app.name}`} title="Edit" onClick={onEdit}>
              <Pencil className="h-3.5 w-3.5" />
            </Button>
          )}
          {canRemove && (
            <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Remove ${app.name}`} title="Remove" onClick={() => setConfirming(true)}>
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

const MODES: { id: ProjectAppMode; label: string; hint: string }[] = [
  { id: 'link', label: 'Link', hint: 'Opens in a new browser tab. Works for every site.' },
  { id: 'embed', label: 'Embed', hint: 'Opens here in the panel. Sites that need a login, save data or refuse to be embedded need a link.' },
];

function AppForm({ project, app, onDone }: { project: Project; app?: ProjectApp; onDone: () => void }) {
  const [name, setName] = useState(app?.name ?? '');
  const [url, setUrl] = useState(app?.url ?? '');
  const [description, setDescription] = useState(app?.description ?? '');
  const [mode, setMode] = useState<ProjectAppMode>(app?.mode ?? 'link');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (busy) return;
    setBusy(true);
    const result = await saveProjectApp(project, { name, url, description, mode }, app);
    setBusy(false);
    if (result.ok === false) { setProblem(result.reason); return; }
    toast.success(app ? 'App updated' : `${name.trim()} is in the App Store`);
    onDone();
  };

  return (
    <div
      role="form"
      aria-label={app ? 'Edit app' : 'New app'}
      className="mx-auto flex max-w-md flex-col gap-3"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement && !e.nativeEvent.isComposing) { e.preventDefault(); void save(); }
      }}
    >
      <PanelTitle title={app ? 'Edit app' : 'New app'} onBack={onDone} />
      <label className="flex flex-col gap-1 text-[12px]">
        Name
        <Input value={name} maxLength={MAX_APP_NAME} onChange={(e) => setName(e.target.value)} className="h-9" />
      </label>
      <label className="flex flex-col gap-1 text-[12px]">
        Web address
        <Input value={url} maxLength={MAX_APP_URL} inputMode="url" autoCapitalize="none" autoCorrect="off" placeholder="https://" onChange={(e) => setUrl(e.target.value)} className="h-9" />
      </label>
      <label className="flex flex-col gap-1 text-[12px]">
        What it is (optional)
        <Input value={description} maxLength={MAX_APP_DESCRIPTION} onChange={(e) => setDescription(e.target.value)} className="h-9" />
      </label>
      <div role="radiogroup" aria-label="How it opens" className="grid grid-cols-2 gap-2">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={mode === m.id}
            onClick={() => setMode(m.id)}
            className={`flex flex-col gap-1 rounded-xl border p-2.5 text-left transition-colors ${mode === m.id ? 'border-primary bg-primary/15' : 'border-border/50 bg-muted/25 hover:bg-muted/50'}`}
          >
            <span className="text-[13px] font-semibold">{m.label}</span>
            <span className="text-[11px] leading-snug text-muted-foreground">{m.hint}</span>
          </button>
        ))}
      </div>
      {problem && <p role="alert" className="text-[12px] text-destructive">{problem}</p>}
      <Button type="button" disabled={busy || !name.trim() || !url.trim()} onClick={() => void save()}>
        {app ? 'Save changes' : 'Add to App Store'}
      </Button>
    </div>
  );
}

function AppPermissions({ project, onBack }: { project: Project; onBack: () => void }) {
  const editors = listAppEditors(project.id, project.owner);
  // Someone who left the project but still has permission can be switched off.
  const people = [...new Set([...project.members, ...editors])].filter((id) => id !== project.owner);
  return (
    <div className="mx-auto flex max-w-md flex-col gap-3" data-testid="app-store-permissions">
      <PanelTitle title="Who can add apps" onBack={onBack} />
      <p className="text-[12px] text-muted-foreground">
        You always can. Turn it on for members you trust, and off again whenever you like. Apps they already added stay until you remove them.
      </p>
      {people.length === 0 ? (
        <p className="py-4 text-center text-[12px] text-muted-foreground">Nobody else is in this project yet.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {people.map((id) => <PermissionRow key={id} project={project} userId={id} allowed={editors.includes(id)} />)}
        </ul>
      )}
    </div>
  );
}

function PermissionRow({ project, userId, allowed }: { project: Project; userId: string; allowed: boolean }) {
  const name = useLandOwnerName(userId) ?? `Member ${userId.slice(0, 8)}`;
  const [busy, setBusy] = useState(false);
  const change = async (next: boolean) => {
    setBusy(true);
    const result = await setAppEditor(project, userId, next);
    setBusy(false);
    if (result.ok === false) toast.error(result.reason);
  };
  return (
    <li className="flex items-center justify-between gap-3 rounded-xl border border-border/50 bg-muted/25 px-3 py-2">
      <span className="min-w-0 truncate text-[13px]">
        {name}
        {!project.members.includes(userId) && <span className="text-[11px] text-muted-foreground"> · left the project</span>}
      </span>
      <Switch checked={allowed} disabled={busy} onCheckedChange={(v) => void change(v)} aria-label={`${name} can add apps`} />
    </li>
  );
}

function PanelTitle({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <Button type="button" size="sm" variant="ghost" onClick={onBack} className="h-8 gap-1 text-[12px]" aria-label="Back to the App Store">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back
      </Button>
      <span className="text-[13px] font-semibold">{title}</span>
    </div>
  );
}

function ProjectAppView({ app, onBack }: { app: ProjectApp; onBack: () => void }) {
  // Beside the tabs a phone leaves an app a sliver, so there it opens fullscreen.
  const [expanded, setExpanded] = useState(() => window.innerWidth < 640);
  // Esc leaves fullscreen first; the builder panel then handles the next one.
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setExpanded(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [expanded]);
  const ExpandIcon = expanded ? Minimize2 : Maximize2;
  return (
    // One wrapper either way, so going fullscreen never reloads the app.
    <div
      className={expanded ? 'fixed inset-0 z-50 flex flex-col gap-2 bg-background p-3' : 'flex h-[74vh] flex-col gap-2'}
      role={expanded ? 'dialog' : undefined}
      aria-label={expanded ? `${app.name}, fullscreen` : undefined}
      data-panel-fullscreen={expanded ? 'true' : undefined}
      data-testid="project-app-view"
    >
      <div className="flex items-center gap-1.5">
        <Button type="button" size="sm" variant="ghost" onClick={onBack} className="h-8 gap-1 text-[12px]" aria-label="Back to the App Store" data-testid="app-back">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back
        </Button>
        <span className="min-w-0 flex-1 truncate text-[12px]">
          <span className="font-semibold">{app.name}</span>
          <span className="text-muted-foreground"> · {hostOf(app.url)}</span>
        </span>
        <a
          href={app.url}
          target="_blank"
          rel="noopener noreferrer"
          title="Blank or not working? Some sites only work in their own tab."
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] text-muted-foreground hover:bg-muted/60 hover:text-foreground"
        >
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> <span className="sr-only sm:not-sr-only">New tab</span>
        </a>
        <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" onClick={() => setExpanded((v) => !v)} aria-label={expanded ? 'Leave fullscreen' : 'Fullscreen'} title={expanded ? 'Leave fullscreen' : 'Fullscreen'}>
          <ExpandIcon className="h-3.5 w-3.5" />
        </Button>
      </div>
      <iframe
        src={app.url}
        title={app.name}
        sandbox={APP_SANDBOX}
        allow="autoplay; fullscreen; gamepad"
        referrerPolicy="strict-origin-when-cross-origin"
        className="min-h-0 w-full flex-1 rounded-lg border border-border/40 bg-white"
      />
    </div>
  );
}

export default ProjectAppStore;
