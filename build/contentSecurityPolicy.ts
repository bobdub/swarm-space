import type { Plugin } from "vite";

/**
 * Scripts run only from this app's own origin. Everything else stays open on
 * purpose: members dial peers, relays and personal servers on any host, watch
 * media from anywhere, and open project apps in frames.
 */
const POLICY: Record<string, string[]> = {
  "default-src": ["'self'"],
  "script-src": [
    "'self'",
    // The MintMe hashing engine is WebAssembly.
    "'wasm-unsafe-eval'",
    // The host's "Edit with Lovable" badge adds one inline script for its
    // close button. If the host rewrites it, the button stops working until
    // this hash is refreshed; the app itself is unaffected.
    "'sha256-rMtRCeJ4Yk5jpztC+/jaFtDclFbMT/8S0iypUz9686Q='",
  ],
  "worker-src": ["'self'", "blob:"],
  "style-src": ["'self'", "'unsafe-inline'"],
  "img-src": ["*", "data:", "blob:"],
  "media-src": ["*", "data:", "blob:"],
  "font-src": ["*", "data:"],
  "connect-src": ["*", "ws:", "wss:", "data:", "blob:"],
  "frame-src": ["*", "data:", "blob:"],
  "object-src": ["'none'"],
  "base-uri": ["'self'"],
  "form-action": ["'self'"],
};

export const CONTENT_SECURITY_POLICY = Object.entries(POLICY)
  .map(([name, sources]) => `${name} ${sources.join(" ")}`)
  .join("; ");

/** Built pages only: the dev server relies on inline scripts for hot reload. */
export function contentSecurityPolicyPlugin(): Plugin {
  return {
    name: "swarm-content-security-policy",
    apply: "build",
    transformIndexHtml: () => [{
      tag: "meta",
      attrs: { "http-equiv": "Content-Security-Policy", content: CONTENT_SECURITY_POLICY },
      injectTo: "head-prepend",
    }],
  };
}
