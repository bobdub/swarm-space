/**
 * webAddress — where the search box of a new tab leads on the ordinary web.
 * Nothing is sent from here: the browser goes there only when the person asks.
 */

const SEARCH_ENGINE = 'https://duckduckgo.com/';

/** `duckduckgo.com` or `example.org/a?b`, the same rule as the browser's address bar (desktop/src/address.cjs). An email address isn't one. */
const BARE_ADDRESS = /^[^\s/@:?#]+\.[a-z]{2,}([/:?#]\S*)?$/i;

/** The link that was typed, or null when it is words to search for. */
export function typedWebAddress(typed: string): URL | null {
  const text = typed.trim();
  const link = /^https?:\/\/\S+$/i.test(text) ? text : BARE_ADDRESS.test(text) ? `https://${text}` : null;
  if (!link) return null;
  try {
    return new URL(link);
  } catch {
    return null;
  }
}

/** DuckDuckGo's results for these words, or its front page when there are none. */
export function webSearchLink(words: string): string {
  const text = words.trim();
  return text ? `${SEARCH_ENGINE}?q=${encodeURIComponent(text)}` : SEARCH_ENGINE;
}
