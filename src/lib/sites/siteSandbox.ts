/**
 * The rules an untrusted peer site runs under. `SiteFrame` applies them.
 *
 * On the web a site runs two frames deep, inside `public/site-frame.html`. Both
 * frames are sandboxed without `allow-same-origin`, so the site has an origin of
 * its own that nothing shares: no storage, no cookies and no reach into the app.
 *
 * What a frame can't stop is a determined page opening a WebRTC connection: no
 * content policy covers it, and `SITE_GUARD` only takes the constructor away from
 * the page itself. The desktop browser does stop it: there a site runs in a
 * process and session of its own with no network (`desktop/src/siteSandbox.cjs`).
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

/** What `public/site-frame.html` and SiteFrame say to each other. */
export const SITE_FRAME_READY = 'swarm-site-ready';
export const SITE_FRAME_SHOW = 'swarm-site-show';
export const SITE_ERROR = 'swarm-site-error';
export const SITE_ERROR_MAX = 500;
/** Also the first word of the console line that says it where there is no frame above. */
export const SITE_LINK = 'swarm-site-link';
export const SITE_LINK_MAX = 200;

/** A hosted page only (`src/lib/hosted/`): an input for the host going up, and the host's answer coming down. Both are JSON text. */
export const SITE_INPUT = 'swarm-site-input';
export const SITE_RESULT = 'swarm-site-result';
export const SITE_INPUT_MAX = 4096;

/**
 * Runs before anything in the site. It is for convenience, not safety: links to
 * a section scroll there (in a frame without an address they would load an error
 * page), a click on any other link is told to the app, and script errors are
 * reported. A site can send the same messages by itself, so the app never acts
 * on a link without asking the member (`SiteLinkPrompt`).
 */
export const SITE_GUARD = `(() => {
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
    try { Object.defineProperty(window, name, { value: undefined }); } catch {}
  }
  const up = window.parent;
  const { info } = console;
  const tell = (href) => up !== window ? up.postMessage({ type: '${SITE_LINK}', href }, '*') : info.call(console, '${SITE_LINK} ' + href);
  // In the desktop view there is nothing above; it reads errors from the console.
  const report = (message) => up !== window && up.postMessage({ type: '${SITE_ERROR}', message: String(message).slice(0, ${SITE_ERROR_MAX}) }, '*');
  addEventListener('error', (event) => { if (event.message) report(event.message); });
  addEventListener('unhandledrejection', (event) => report(event.reason));
  addEventListener('click', (event) => {
    const link = event.composedPath().find((node) => node instanceof Element && node.matches('a, area'));
    if (!link) return;
    const href = link.getAttribute('href') ?? link.getAttribute('xlink:href');
    if (href === null) return;
    const handled = event.defaultPrevented;
    event.preventDefault();
    if (handled) return;
    if (href.startsWith('#')) {
      let id = href.slice(1);
      try { id = decodeURIComponent(id); } catch {}
      const target = id && (document.getElementById(id) ?? document.getElementsByName(id)[0]);
      if (target) target.scrollIntoView();
      else if (!id || id.toLowerCase() === 'top') scrollTo(0, 0);
    } else if (event.isTrusted && href.trim() && href.length <= ${SITE_LINK_MAX}) tell(href.trim());
  });
})();`;

/**
 * What a hosted page gets besides: `swarm.send(input)`, `swarm.restart()` and
 * `swarm.onShow((show, info) => …)`. It only carries words. The rules run on the
 * author's device, and whatever a page claims about a win is ignored there.
 */
export const HOSTED_BRIDGE = `(() => {
  const up = window.parent;
  const { info } = console;
  const { parse, stringify } = JSON;
  const tell = (text) => {
    if (text.length > ${SITE_INPUT_MAX}) throw new Error('That input is too large to send.');
    if (up !== window) up.postMessage({ type: '${SITE_INPUT}', text }, '*');
    else info.call(console, '${SITE_INPUT} ' + text);
  };
  let last = null;
  const readers = [];
  addEventListener('message', (event) => {
    if (event.data?.type !== '${SITE_RESULT}' || (up !== window && event.source !== up)) return;
    event.stopImmediatePropagation();
    last = parse(event.data.text);
    for (const reader of readers) reader(last.show, last.info);
  });
  Object.defineProperty(window, 'swarm', { value: Object.freeze({
    send(input) { tell(stringify({ input: input ?? null })); },
    restart() { tell(stringify({ restart: true })); },
    onShow(reader) { readers.push(reader); if (last) reader(last.show, last.info); },
  }) });
  tell(stringify({ ready: true }));
})();`;

/** The site's page with the guard ahead of everything in it, for the inner frame. */
export function guardSiteDocument(siteDocument: string, hosted = false): string {
  return `<!doctype html><script>${SITE_GUARD}</script>${hosted ? `<script>${HOSTED_BRIDGE}</script>` : ''}${siteDocument}`;
}

/** The site as an address for the desktop browser's view, which has no frame around it. */
export function siteViewAddress(siteDocument: string, hosted = false): string {
  const page = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${SITE_POLICY}"><script>${SITE_GUARD}</script>${hosted ? `<script>${HOSTED_BRIDGE}</script>` : ''}${siteDocument}`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(page)}`;
}
