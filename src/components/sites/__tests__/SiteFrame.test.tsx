import { readFileSync } from 'node:fs';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SITE_ERROR, SITE_FRAME_READY, SITE_FRAME_SHOW, SITE_LINK, SITE_POLICY, guardSiteDocument, siteViewAddress } from '@/lib/sites/siteSandbox';
import { SiteFrame } from '../SiteFrame';

const frameOf = (container: HTMLElement) => container.querySelector('iframe') as HTMLIFrameElement;
const send = (source: Window | null, data: unknown) =>
  fireEvent(window, new MessageEvent('message', { source, data }));

afterEach(() => vi.restoreAllMocks());

describe('SiteFrame', () => {
  it('shows the site only inside a scripts-only sandbox, once its holder is ready', () => {
    const { container } = render(<SiteFrame document="<p>hello</p>" title="My site" />);
    const frame = frameOf(container);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.title).toBe('My site');
    expect(frame.getAttribute('src')).toBe('/site-frame.html');
    const post = vi.spyOn(frame.contentWindow as Window, 'postMessage').mockImplementation(() => {});
    send(window, { type: SITE_FRAME_READY });
    expect(post).not.toHaveBeenCalled();
    send(frame.contentWindow, { type: SITE_FRAME_READY });
    expect(post).toHaveBeenCalledExactlyOnceWith({ type: SITE_FRAME_SHOW, html: guardSiteDocument('<p>hello</p>') }, '*');
  });

  it('starts a fresh frame for a new page, and keeps it for a new title', () => {
    const { container, rerender } = render(<SiteFrame document="one" title="a" />);
    const first = frameOf(container);
    rerender(<SiteFrame document="one" title="b" />);
    expect(frameOf(container)).toBe(first);
    rerender(<SiteFrame document="two" title="b" />);
    expect(frameOf(container)).not.toBe(first);
  });

  it('passes on error reports from its own frame only', () => {
    const onError = vi.fn();
    const { container } = render(<SiteFrame document="x" title="x" onError={onError} />);
    const own = frameOf(container).contentWindow;
    send(window, { type: SITE_ERROR, message: 'from elsewhere' });
    send(own, { type: 'other', message: 'wrong type' });
    send(own, { type: SITE_ERROR, message: { not: 'text' } });
    send(own, null);
    expect(onError).not.toHaveBeenCalled();
    send(own, { type: SITE_ERROR, message: 'y'.repeat(9000) });
    expect(onError).toHaveBeenCalledExactlyOnceWith('y'.repeat(500));
  });

  it('stops listening to a page that never stops failing', () => {
    const onError = vi.fn();
    const { container } = render(<SiteFrame document="x" title="x" onError={onError} />);
    for (let i = 0; i < 200; i += 1) send(frameOf(container).contentWindow, { type: SITE_ERROR, message: 'no' });
    expect(onError).toHaveBeenCalledTimes(50);
  });

  it('uses the separate view in Swarm Browser, and reports only its errors', () => {
    vi.spyOn(customElements, 'get').mockImplementation((name) => (name === 'webview' ? HTMLElement : undefined));
    const onError = vi.fn();
    const { container } = render(<SiteFrame document="<p>hello</p>" title="x" onError={onError} />);
    const view = container.querySelector('webview') as HTMLElement;
    expect(container.querySelector('iframe')).toBeNull();
    expect(view.getAttribute('src')).toBe(siteViewAddress('<p>hello</p>'));
    fireEvent(view, Object.assign(new Event('console-message'), { level: 1, message: 'a log line' }));
    fireEvent(view, Object.assign(new Event('console-message'), { level: 3, message: 'Uncaught Error: boom' }));
    expect(onError).toHaveBeenCalledExactlyOnceWith('Uncaught Error: boom');
  });

  it('opens the site on its own screen in the Android app, never in the page, and reports what failed there', async () => {
    const open = vi.fn().mockResolvedValue({ errors: ['broken', 7] });
    vi.stubGlobal('Capacitor', { Plugins: { SwarmSites: { open } } });
    try {
      const onError = vi.fn();
      const { container, getByRole } = render(<SiteFrame document="<p>hello</p>" title="Garden" onError={onError} />);
      expect(container.querySelector('iframe, webview')).toBeNull();
      expect(open).not.toHaveBeenCalled();
      fireEvent.click(getByRole('button', { name: 'Open Garden' }));
      expect(open).toHaveBeenCalledExactlyOnceWith({ title: 'Garden', html: guardSiteDocument('<p>hello</p>') });
      await waitFor(() => expect(getByRole('button')).toBeEnabled());
      expect(onError).toHaveBeenCalledExactlyOnceWith('broken');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('passes on a link from its own frame, only while the member is doing something, and not in floods', () => {
    const onLink = vi.fn();
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const { container } = render(<SiteFrame document="x" title="x" onLink={onLink} />);
    const own = frameOf(container).contentWindow;
    vi.stubGlobal('navigator', { userActivation: { isActive: false } });
    try {
      send(own, { type: SITE_LINK, href: 'swarm://pond' });
      expect(onLink).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
    send(window, { type: SITE_LINK, href: 'swarm://pond' });
    send(own, { type: SITE_LINK, href: 7 });
    send(own, { type: SITE_LINK, href: 'x'.repeat(201) });
    expect(onLink).not.toHaveBeenCalled();
    for (let i = 0; i < 50; i += 1) send(own, { type: SITE_LINK, href: 'swarm://pond' });
    expect(onLink).toHaveBeenCalledExactlyOnceWith('swarm://pond', false);
    now.mockReturnValue(2000);
    send(own, { type: SITE_LINK, href: 'swarm://pond' });
    expect(onLink).toHaveBeenCalledTimes(2);
  });

  it('hears links in Swarm Browser too: on the console of the desktop view, and with the answer on Android', async () => {
    const onLink = vi.fn();
    const custom = vi.spyOn(customElements, 'get').mockImplementation((name) => (name === 'webview' ? HTMLElement : undefined));
    const desktop = render(<SiteFrame document="x" title="x" onLink={onLink} />);
    const say = (message: string) => fireEvent(desktop.container.querySelector('webview')!, Object.assign(new Event('console-message'), { level: 1, message }));
    say('something else');
    say(`${SITE_LINK} swarm://pond`);
    expect(onLink).toHaveBeenCalledExactlyOnceWith('swarm://pond', false);
    custom.mockRestore();
    desktop.unmount();

    vi.stubGlobal('Capacitor', { Plugins: { SwarmSites: { open: async () => ({ errors: [], link: 'swarm://lake' }) } } });
    try {
      const phone = render(<SiteFrame document="x" title="Garden" onLink={onLink} />);
      fireEvent.click(phone.getByRole('button', { name: 'Open Garden' }));
      await waitFor(() => expect(onLink).toHaveBeenLastCalledWith('swarm://lake', true));
    } finally { vi.unstubAllGlobals(); }
  });

  it('gives a site in the Android app the same word for a link', () => {
    const java = readFileSync('mobile/android/app/src/main/java/network/swarmspace/browser/SiteActivity.java', 'utf8');
    expect(java).toContain(`LINK_LINE = "${SITE_LINK} "`);
  });

  it('gives a site in the Android app the same policy', () => {
    const java = readFileSync('mobile/android/app/src/main/java/network/swarmspace/browser/SiteActivity.java', 'utf8');
    const written = /POLICY = ([^;]*(?:"[^"]*"[^;"]*)+);/.exec(java)?.[1] ?? '';
    const policy = [...written.matchAll(/"([^"]*)"/g)].map((part) => part[1]).join('');
    expect(policy).toBe(`sandbox allow-scripts; ${SITE_POLICY}`);
  });
});
