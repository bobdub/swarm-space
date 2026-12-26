import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { phoneSites } from '@/lib/sites/phoneSites';
import {
  SITE_ERROR,
  SITE_ERROR_MAX,
  SITE_FRAME_READY,
  SITE_FRAME_SHOW,
  SITE_INPUT,
  SITE_INPUT_MAX,
  SITE_LINK,
  SITE_LINK_MAX,
  SITE_RESULT,
  SITE_SANDBOX,
  guardSiteDocument,
  siteViewAddress,
} from '@/lib/sites/siteSandbox';
import { cn } from '@/lib/utils';

/** A page that fails on every animation frame shouldn't flood whoever listens. */
const MAX_REPORTS = 50;
/** Nor should one that keeps asking to open links. */
const LINK_GAP_MS = 400;
/** What a hosted page may send in one go, and how much of it comes back each second. Its host has limits of its own. */
const INPUT_BURST = 16;
const INPUTS_PER_SECOND = 8;

/** The link between a hosted page and the device that runs its rules. */
export interface HostedLink {
  /** What the page should show now, as JSON, or null until the host has answered. */
  result: string | null;
  /** An input from the page, as JSON. Untrusted. */
  onInput: (data: string) => void;
  onRestart: () => void;
}

interface SiteFrameProps {
  /** The site as one self-contained HTML page. It is not trusted. */
  document: string;
  title: string;
  className?: string;
  /** Script errors in the site. The text comes from the site: show it as plain text only. */
  onError?: (message: string) => void;
  /**
   * A link in the site was followed, given as the site wrote it. A site's script
   * can claim this too, so ask the member before opening anything, unless
   * `agreed` says that Swarm Browser has asked already.
   */
  onLink?: (href: string, agreed: boolean) => void;
  /** Only for a hosted page: gives it `swarm.send` and `swarm.onShow`. */
  hosted?: HostedLink;
  /** On Android, where a site has a screen of its own: that screen was closed. */
  onClosed?: () => void;
}

/** The one thing asked of the desktop view's element that React's types leave out. */
type SiteViewElement = HTMLWebViewElement & { executeJavaScript(code: string): Promise<unknown> };

/** Only Swarm Browser has this element; there a site gets a process of its own. */
const hasSiteView = () => customElements.get('webview') !== undefined;

/** Runs an untrusted site with no way to the app, its storage, or the network. */
export function SiteFrame({ document: siteDocument, ...rest }: SiteFrameProps) {
  const Holder = phoneSites() ? PhoneView : hasSiteView() ? DesktopView : WebFrame;
  // A new page gets a new frame: changing a frame's page would add a step to Back.
  return <Holder key={siteDocument} html={siteDocument} {...rest} />;
}

type HolderProps = Omit<SiteFrameProps, 'document'> & { html: string };

/** Passes reports on to the newest `onError`, up to the limit. */
function useReporter(onError: SiteFrameProps['onError']) {
  const listener = useRef(onError);
  useEffect(() => { listener.current = onError; }, [onError]);
  const reports = useRef(0);
  return useRef((message: unknown) => {
    if (typeof message !== 'string' || reports.current >= MAX_REPORTS) return;
    reports.current += 1;
    listener.current?.(message.slice(0, SITE_ERROR_MAX));
  }).current;
}

/** Passes links on to the newest `onLink`, a few a second at most. */
function useLinks(onLink: SiteFrameProps['onLink']) {
  const listener = useRef(onLink);
  useEffect(() => { listener.current = onLink; }, [onLink]);
  const last = useRef(-Infinity);
  return useRef((href: unknown, agreed = false) => {
    if (typeof href !== 'string' || !href || href.length > SITE_LINK_MAX) return;
    if (performance.now() - last.current < LINK_GAP_MS) return;
    last.current = performance.now();
    listener.current?.(href, agreed);
  }).current;
}

/** Reads a hosted page's messages, and hands the newest result to `show` whenever it changes or the page has just loaded. */
function useHosted(hosted: HostedLink | undefined, show: (text: string) => void) {
  const link = useRef(hosted);
  const shower = useRef(show);
  useEffect(() => { link.current = hosted; shower.current = show; });
  const result = hosted?.result ?? null;
  useEffect(() => { if (result !== null) shower.current(result); }, [result]);
  const allowance = useRef({ left: INPUT_BURST, at: 0 });
  return useRef((text: unknown) => {
    if (!link.current || typeof text !== 'string' || text.length > SITE_INPUT_MAX) return;
    let said: { input?: unknown; restart?: unknown; ready?: unknown };
    try { said = JSON.parse(text) ?? {}; } catch { return; }
    if (said.ready === true) {
      if (link.current.result !== null) shower.current(link.current.result);
      return;
    }
    const at = performance.now();
    const left = Math.min(INPUT_BURST, allowance.current.left + (at - allowance.current.at) / 1000 * INPUTS_PER_SECOND);
    allowance.current = { left: left >= 1 ? left - 1 : left, at };
    if (left < 1) return;
    if (said.restart === true) link.current.onRestart();
    else if ('input' in said) link.current.onInput(JSON.stringify(said.input));
  }).current;
}

function WebFrame({ html, title, className, onError, onLink, hosted }: HolderProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const report = useReporter(onError);
  const follow = useLinks(onLink);
  const isHosted = !!hosted;
  const heard = useHosted(hosted, (text) => frame.current?.contentWindow?.postMessage({ type: SITE_RESULT, text }, '*'));

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      const holder = frame.current?.contentWindow;
      if (!holder || event.source !== holder) return;
      const { type, message, href, text } = (event.data ?? {}) as { type?: unknown; message?: unknown; href?: unknown; text?: unknown };
      // '*' because a sandboxed frame has no origin to name.
      if (type === SITE_FRAME_READY) holder.postMessage({ type: SITE_FRAME_SHOW, html: guardSiteDocument(html, isHosted) }, '*');
      else if (type === SITE_ERROR) report(message);
      else if (type === SITE_INPUT) heard(text);
      // A click inside the frame counts as one here too, and no script can fake that.
      else if (type === SITE_LINK && navigator.userActivation?.isActive !== false) follow(href);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [html, isHosted, report, follow, heard]);

  return (
    <iframe
      ref={frame}
      title={title}
      sandbox={SITE_SANDBOX}
      referrerPolicy="no-referrer"
      src={`${import.meta.env.BASE_URL}site-frame.html`}
      className={cn('h-full w-full border-0 bg-white', className)}
    />
  );
}

/** What the desktop app allows in here is decided in `desktop/src/siteSandbox.cjs`. */
function DesktopView({ html, title, className, onError, onLink, hosted }: HolderProps) {
  const view = useRef<SiteViewElement>(null);
  const report = useReporter(onError);
  const follow = useLinks(onLink);
  const isHosted = !!hosted;
  const address = useMemo(() => siteViewAddress(html, isHosted), [html, isHosted]);
  const heard = useHosted(hosted, (text) => {
    // The message is JSON inside a JSON string, so nothing in it can end the script.
    const message = JSON.stringify({ type: SITE_RESULT, text });
    // Refused until the page is there; it asks for the result itself once it is.
    try { void view.current?.executeJavaScript(`window.dispatchEvent(new MessageEvent('message', { data: ${message} }))`).catch(() => undefined); } catch { /* not attached yet */ }
  });

  useEffect(() => {
    const element = view.current;
    const receive = (event: Event) => {
      const { level, message } = event as Event & { level?: number; message?: unknown };
      if (level === 3) report(message);
      else if (typeof message === 'string' && message.startsWith(`${SITE_LINK} `)) follow(message.slice(SITE_LINK.length + 1));
      else if (typeof message === 'string' && message.startsWith(`${SITE_INPUT} `)) heard(message.slice(SITE_INPUT.length + 1));
    };
    element?.addEventListener('console-message', receive);
    return () => element?.removeEventListener('console-message', receive);
  }, [report, follow, heard]);

  return <webview ref={view} title={title} src={address} className={cn('flex h-full w-full bg-white', className)} />;
}

/** On Android a site opens in a sandbox with a screen of its own. What it may do there is decided in `SiteActivity.java`. */
function PhoneView({ html, title, className, onError, onLink, onClosed }: HolderProps) {
  const report = useReporter(onError);
  const follow = useLinks(onLink);
  const [state, setState] = useState<'closed' | 'open' | 'failed'>('closed');

  const open = async () => {
    setState('open');
    try {
      const result = await phoneSites()?.open({ title, html: guardSiteDocument(html) });
      if (Array.isArray(result?.errors)) result.errors.forEach(report);
      setState('closed');
      follow(result?.link, true);
      onClosed?.();
    } catch {
      setState('failed');
    }
  };

  return (
    <div className={cn('flex h-full w-full flex-col items-center justify-center gap-4 bg-background p-6 text-center', className)}>
      <p className="max-w-sm text-sm text-muted-foreground">
        A member made this page. It opens in a sandbox, with no access to your account or the internet.
      </p>
      <Button type="button" disabled={state === 'open'} onClick={() => void open()}>Open {title}</Button>
      {state === 'failed' && <p role="alert" className="text-sm text-destructive">This site could not be opened.</p>}
    </div>
  );
}

export default SiteFrame;
