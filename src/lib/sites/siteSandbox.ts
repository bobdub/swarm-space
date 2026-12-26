/**
 * The rules an untrusted peer site runs under, and the document that applies them.
 *
 * On the web a site runs two frames deep. The outer frame is ours: its content
 * policy allows no network and no framed addresses, and a policy covers the
 * frames inside it, so the site in the inner frame can neither fetch anything
 * nor send itself to another address. Both frames are sandboxed without
 * `allow-same-origin`, so the site has an origin of its own that nothing shares:
 * no storage, no cookies and no reach into the app.
 *
 * Two things a frame can't stop, which the desktop browser's own view does:
 * a determined page can still open a WebRTC connection (no content policy covers
 * it; `SITE_GUARD` only takes the constructor away from the page itself), and a
 * page stuck in a loop can make the tab hang.
 */

export const SITE_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'media-src data: blob:',
  'font-src data:',
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

/** Scripts only: no same origin, popups, forms, downloads, dialogs or leaving the page. */
export const SITE_SANDBOX = 'allow-scripts';

/** Marks an error report the outer frame passes up from the site. */
export const SITE_ERROR = 'swarm-site-error';
export const SITE_ERROR_MAX = 500;

/**
 * Runs before anything in the site. It is for convenience, not safety: links to
 * a section scroll there (in a frame without an address they would load an error
 * page), other links do nothing, and script errors are reported.
 */
export const SITE_GUARD = `(() => {
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
    try { Object.defineProperty(window, name, { value: undefined }); } catch {}
  }
  const up = window.parent;
  const report = (message) => up.postMessage({ type: '${SITE_ERROR}', message: String(message).slice(0, ${SITE_ERROR_MAX}) }, '*');
  addEventListener('error', (event) => { if (event.message) report(event.message); });
  addEventListener('unhandledrejection', (event) => report(event.reason));
  addEventListener('click', (event) => {
    const link = event.composedPath().find((node) => node instanceof Element && node.matches('a, area'));
    if (!link) return;
    const href = link.getAttribute('href') ?? link.getAttribute('xlink:href');
    if (href === null) return;
    const handled = event.defaultPrevented;
    event.preventDefault();
    if (!handled && href.startsWith('#')) {
      let id = href.slice(1);
      try { id = decodeURIComponent(id); } catch {}
      const target = id && (document.getElementById(id) ?? document.getElementsByName(id)[0]);
      if (target) target.scrollIntoView();
      else if (!id || id.toLowerCase() === 'top') scrollTo(0, 0);
    }
  });
})();`;

/** Passes the site's error reports up, and nothing else it may send. */
const RELAY = `addEventListener('message', (event) => {
  const site = document.querySelector('iframe');
  if (event.source !== site.contentWindow || event.data?.type !== '${SITE_ERROR}') return;
  parent.postMessage({ type: '${SITE_ERROR}', message: String(event.data.message).slice(0, ${SITE_ERROR_MAX}) }, '*');
});`;

const escapeAttribute = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** The site's page with the guard ahead of everything in it. */
export function guardSiteDocument(siteDocument: string): string {
  return `<!doctype html><script>${SITE_GUARD}</script>${siteDocument}`;
}

/** The outer frame's document, holding the site in its inner frame. */
export function sandboxSiteDocument(siteDocument: string): string {
  return [
    '<!doctype html><html><head>',
    `<meta http-equiv="Content-Security-Policy" content="${SITE_POLICY}">`,
    '<style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block;overflow:hidden}</style>',
    `<script>${RELAY}</script>`,
    '</head><body>',
    `<iframe title="Site" sandbox="${SITE_SANDBOX}" referrerpolicy="no-referrer" srcdoc="${escapeAttribute(guardSiteDocument(siteDocument))}"></iframe>`,
    '</body></html>',
  ].join('');
}
