import { describe, expect, it } from 'vitest';
import { SITE_POLICY, SITE_SANDBOX, guardSiteDocument, sandboxSiteDocument } from '../siteSandbox';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('site sandbox document', () => {
  it('puts the policy ahead of the frame that holds the site', () => {
    const page = parse(sandboxSiteDocument('<p>hi</p>'));
    const policy = page.head.querySelector('meta[http-equiv="Content-Security-Policy"]');
    expect(policy?.getAttribute('content')).toBe(SITE_POLICY);
    expect(page.head.firstElementChild).toBe(policy);
  });

  it('allows no network, no framed addresses and no form targets', () => {
    expect(SITE_POLICY).toContain("default-src 'none'");
    expect(SITE_POLICY).toContain("frame-src 'none'");
    expect(SITE_POLICY).toContain("form-action 'none'");
    expect(SITE_POLICY).not.toMatch(/https?:|\*|'self'|connect-src/);
  });

  it('never gives the site the origin of the app', () => {
    expect(SITE_SANDBOX).toBe('allow-scripts');
    const frames = parse(sandboxSiteDocument('')).querySelectorAll('iframe');
    expect(frames).toHaveLength(1);
    expect(frames[0].getAttribute('sandbox')).toBe('allow-scripts');
  });

  it('keeps a site from breaking out of its frame', () => {
    const site = `"></iframe><script id="escaped"></script>'&quot;></iframe><img src=x>&amp;`;
    const page = parse(sandboxSiteDocument(site));
    expect(page.querySelectorAll('iframe')).toHaveLength(1);
    expect(page.querySelector('#escaped, img')).toBeNull();
    expect(page.querySelector('iframe')?.getAttribute('srcdoc')).toBe(guardSiteDocument(site));
  });

  it('runs the guard before anything in the site, in standards mode', () => {
    const page = parse(guardSiteDocument('<!doctype html><html lang="nl"><head><script id="theirs"></script></head><body>x</body></html>'));
    expect(page.compatMode).toBe('CSS1Compat');
    expect(page.documentElement.lang).toBe('nl');
    expect(page.scripts[0].textContent).toContain('RTCPeerConnection');
    expect(page.scripts[1].id).toBe('theirs');
  });
});
