/**
 * A web address someone typed, as a link that is safe to open. A missing
 * scheme becomes https; anything that isn't a plain web address gives null.
 */
export function parseWebLink(value: unknown): { href: string; hostname: string } | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return null;
  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^/?#:]+\.[^/?#:]+:\d/.test(text);
  try {
    const url = new URL(hasScheme ? text : `https://${text}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname.includes(".") || url.username || url.password) return null;
    return { href: url.href, hostname: url.hostname };
  } catch {
    return null;
  }
}
