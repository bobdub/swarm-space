import { useEffect, useMemo, useRef } from 'react';
import {
  SITE_ERROR,
  SITE_ERROR_MAX,
  SITE_FRAME_READY,
  SITE_FRAME_SHOW,
  SITE_SANDBOX,
  guardSiteDocument,
  siteViewAddress,
} from '@/lib/sites/siteSandbox';
import { cn } from '@/lib/utils';

/** A page that fails on every animation frame shouldn't flood whoever listens. */
const MAX_REPORTS = 50;

interface SiteFrameProps {
  /** The site as one self-contained HTML page. It is not trusted. */
  document: string;
  title: string;
  className?: string;
  /** Script errors in the site. The text comes from the site: show it as plain text only. */
  onError?: (message: string) => void;
}

/** Only Swarm Browser has this element; there a site gets a process of its own. */
const hasSiteView = () => customElements.get('webview') !== undefined;

/** Runs an untrusted site with no way to the app, its storage, or the network. */
export function SiteFrame({ document: siteDocument, ...rest }: SiteFrameProps) {
  const Holder = hasSiteView() ? DesktopView : WebFrame;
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

function WebFrame({ html, title, className, onError }: HolderProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const report = useReporter(onError);

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      const holder = frame.current?.contentWindow;
      if (!holder || event.source !== holder) return;
      const { type, message } = (event.data ?? {}) as { type?: unknown; message?: unknown };
      // '*' because a sandboxed frame has no origin to name.
      if (type === SITE_FRAME_READY) holder.postMessage({ type: SITE_FRAME_SHOW, html: guardSiteDocument(html) }, '*');
      else if (type === SITE_ERROR) report(message);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [html, report]);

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
function DesktopView({ html, title, className, onError }: HolderProps) {
  const view = useRef<HTMLWebViewElement>(null);
  const report = useReporter(onError);
  const address = useMemo(() => siteViewAddress(html), [html]);

  useEffect(() => {
    const element = view.current;
    const receive = (event: Event) => {
      const { level, message } = event as Event & { level?: number; message?: unknown };
      if (level === 3) report(message);
    };
    element?.addEventListener('console-message', receive);
    return () => element?.removeEventListener('console-message', receive);
  }, [report]);

  return <webview ref={view} title={title} src={address} className={cn('flex h-full w-full bg-white', className)} />;
}

export default SiteFrame;
