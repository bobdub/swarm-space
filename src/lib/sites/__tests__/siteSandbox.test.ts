import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  SITE_ERROR,
  SITE_FRAME_READY,
  SITE_FRAME_SHOW,
  SITE_LINK,
  SITE_LINK_MAX,
  SITE_POLICY,
  SITE_SANDBOX,
  guardSiteDocument,
  siteViewAddress,
} from '../siteSandbox';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const POLICY_TAG = 'meta[http-equiv="Content-Security-Policy"]';

describe('what a site may do', () => {
  it('is scripts and styles, with no network, framed addresses or form targets', () => {
    expect(SITE_SANDBOX).toBe('allow-scripts');
    expect(SITE_POLICY).toContain("default-src 'none'");
    expect(SITE_POLICY).toContain("frame-src 'none'");
    expect(SITE_POLICY).toContain("form-action 'none'");
    expect(SITE_POLICY).not.toMatch(/https?:|\*|'self'|connect-src/);
  });
});

describe('site-frame.html', () => {
  const file = readFileSync('public/site-frame.html', 'utf8');
  const page = parse(file);

  it('carries the same policy, ahead of its script', () => {
    const policy = page.head.querySelector(POLICY_TAG);
    expect(policy?.getAttribute('content')).toBe(SITE_POLICY);
    expect(page.head.querySelector('script')).toBeNull();
  });

  it('uses the same words and sandbox as SiteFrame, and runs only when sandboxed', () => {
    const script = page.body.querySelector('script')?.textContent ?? '';
    for (const word of [SITE_ERROR, SITE_LINK, SITE_FRAME_READY, SITE_FRAME_SHOW]) expect(script).toContain(`'${word}'`);
    expect(script).toContain(`slice(0, ${SITE_LINK_MAX})`);
    expect(script).toContain(`setAttribute('sandbox', '${SITE_SANDBOX}')`);
    expect(script.replace(/^\s*\/\/.*$/gm, '').trim()).toMatch(/^if \(self\.origin === 'null'/);
  });
});

describe('the page a site becomes', () => {
  const site = '<!doctype html><html lang="nl"><head><script id="theirs"></script></head><body>ë & "x"</body></html>';

  it('starts with the guard, in standards mode', () => {
    const page = parse(guardSiteDocument(site));
    expect(page.compatMode).toBe('CSS1Compat');
    expect(page.documentElement.lang).toBe('nl');
    expect(page.scripts[0].textContent).toContain('RTCPeerConnection');
    expect(page.scripts[1].id).toBe('theirs');
  });

  it('has the policy before everything else in the desktop view', () => {
    const address = siteViewAddress(site);
    const start = 'data:text/html;charset=utf-8,';
    expect(address.startsWith(start)).toBe(true);
    const page = parse(decodeURIComponent(address.slice(start.length)));
    expect(page.head.firstElementChild?.matches(POLICY_TAG)).toBe(true);
    expect(page.head.firstElementChild?.getAttribute('content')).toBe(SITE_POLICY);
    expect(page.body.textContent).toBe('ë & "x"');
  });
});
