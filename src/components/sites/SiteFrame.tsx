import { useEffect, useMemo, useRef } from 'react';
import { SITE_ERROR, SITE_ERROR_MAX, SITE_SANDBOX, sandboxSiteDocument } from '@/lib/sites/siteSandbox';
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

/** Runs an untrusted site with no way to the app, its storage, or the network. */
export function SiteFrame({ document: siteDocument, title, className, onError }: SiteFrameProps) {
  const sandboxed = useMemo(() => sandboxSiteDocument(siteDocument), [siteDocument]);
  // A new page gets a new frame: changing a frame's page would add a step to Back.
  return <Frame key={sandboxed} sandboxed={sandboxed} title={title} className={className} onError={onError} />;
}

function Frame({ sandboxed, title, className, onError }: Omit<SiteFrameProps, 'document'> & { sandboxed: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const listener = useRef(onError);
  useEffect(() => { listener.current = onError; }, [onError]);

  useEffect(() => {
    let reports = 0;
    const receive = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const { type, message } = (event.data ?? {}) as { type?: unknown; message?: unknown };
      if (type !== SITE_ERROR || typeof message !== 'string' || reports >= MAX_REPORTS) return;
      reports += 1;
      listener.current?.(message.slice(0, SITE_ERROR_MAX));
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, []);

  return (
    <iframe
      ref={frame}
      title={title}
      sandbox={SITE_SANDBOX}
      referrerPolicy="no-referrer"
      srcDoc={sandboxed}
      className={cn('h-full w-full border-0 bg-white', className)}
    />
  );
}

export default SiteFrame;
