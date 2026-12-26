/**
 * The two ways a page reaches its visitors.
 *
 * - **Full distribution**: the ordinary site. Every visitor holds all of its
 *   code, so nothing in it can be trusted to decide who won.
 * - **Hosted**: the author's device keeps the rules, runs them for each player
 *   and sends only a view. Only such a page can have a Page Vault.
 *
 * What is published for a hosted page is a small ordinary site that says so
 * and names the device to ask. The type is part of its HTML and not a field of
 * the signed record, because devices on older releases refuse a record whose
 * signature covers a field they don't know, and drop a field it doesn't cover.
 * This way they check it, keep it and pass it on like any site, and show the
 * notice in it.
 */
import type { SiteContent } from '@/lib/sites/siteDocument';

export type PageType = 'distributed' | 'hosted';

/** The longest rules, as text. */
export const RULES_MAX_CHARS = 256 * 1024;
/** One player's state, and what is shown to them, as JSON. */
export const STATE_MAX_CHARS = 32 * 1024;
/** One input from a page, as JSON. */
export const INPUT_MAX_CHARS = 4 * 1024;

const PEER_ID = /^peer-[a-zA-Z0-9_-]{1,120}$/;
const MARK = /^<meta name="swarm-page" content="hosted" data-host="(peer-[a-zA-Z0-9_-]{1,120})">/;

/** The device that hosts this page, or null for an ordinary site. */
export const hostOf = (content: SiteContent): string | null => MARK.exec(content.html)?.[1] ?? null;

/** What is published for a hosted page. Nothing of its view or rules is in it, only its title and description. */
export function hostedNotice(view: SiteContent, hostPeerId: string): SiteContent {
  if (!PEER_ID.test(hostPeerId)) throw new Error('This device has no peer id yet.');
  const page = new DOMParser().parseFromString(view.html, 'text/html');
  const about = page.createElement('meta');
  about.setAttribute('name', 'description');
  about.setAttribute('content', page.querySelector('meta[name="description" i]')?.getAttribute('content')?.slice(0, 300) || 'A page hosted live by its author.');
  return {
    title: view.title,
    html: `<meta name="swarm-page" content="hosted" data-host="${hostPeerId}">\n${about.outerHTML}\n<main>\n  <h1>Hosted live</h1>\n  <p>This page runs on its author's device. Update SWARM to open it.</p>\n</main>`,
    css: 'body { margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: system-ui, sans-serif; text-align: center; padding: 1rem; }',
    js: '',
  };
}

/** Why these rules can't be published, in words for the author, or null when they can. */
export function rulesProblem(rules: string): string | null {
  if (!rules.trim()) return 'Write the rules first. They need a start and a play function.';
  if (rules.length > RULES_MAX_CHARS) return `The rules are over the ${RULES_MAX_CHARS / 1024} KB limit.`;
  return null;
}

/** A small working game, to start from. */
export const HOSTED_EXAMPLE: { view: SiteContent; rules: string } = {
  view: {
    title: 'Guess my number',
    html: '<meta name="description" content="Guess a number from 1 to 20 in four tries.">\n<main>\n  <h1>Guess my number</h1>\n  <p id="message">Getting ready…</p>\n  <form id="guess">\n    <input id="number" type="number" min="1" max="20" aria-label="Your guess" required>\n    <button>Guess</button>\n  </form>\n  <button id="again" hidden>Play again</button>\n</main>',
    css: 'body {\n  margin: 0;\n  min-height: 100vh;\n  display: grid;\n  place-items: center;\n  font-family: system-ui, sans-serif;\n  text-align: center;\n  color: #fff;\n  background: linear-gradient(135deg, #3b1d8f, #0b7285);\n}\n\ninput, button {\n  font: inherit;\n  padding: 0.6rem 1rem;\n  border: 0;\n  border-radius: 0.5rem;\n}',
    js: "const message = document.getElementById('message');\nconst form = document.getElementById('guess');\nconst number = document.getElementById('number');\nconst again = document.getElementById('again');\n\n// Runs each time the host answers.\nswarm.onShow((show, info) => {\n  message.textContent = show.message;\n  form.hidden = info.over;\n  again.hidden = !info.over;\n});\n\n// The sandbox blocks sending a form, so read the button and Enter instead.\nconst guess = () => { if (number.value) swarm.send({ guess: Number(number.value) }); number.value = ''; };\nform.querySelector('button').onclick = (event) => { event.preventDefault(); guess(); };\nnumber.onkeydown = (event) => { if (event.key === 'Enter') { event.preventDefault(); guess(); } };\nagain.onclick = () => swarm.restart();",
  },
  rules: "// Runs only on your device. Visitors never receive this code or the state.\n\nfunction start({ random }) {\n  return {\n    state: { secret: 1 + Math.floor(random() * 20), tries: 4 },\n    show: { message: 'I picked a number from 1 to 20. You have 4 tries.' },\n  };\n}\n\nfunction play({ state, input }) {\n  const guess = input.guess;\n  // Never trust an input: anyone can send anything.\n  if (!Number.isInteger(guess) || guess < 1 || guess > 20) {\n    return { state, show: { message: 'Pick a whole number from 1 to 20.' } };\n  }\n  if (guess === state.secret) {\n    return { state, show: { message: 'Yes! ' + guess + ' it is.' }, win: true };\n  }\n  const tries = state.tries - 1;\n  if (tries === 0) {\n    return { state, show: { message: 'Out of tries. It was ' + state.secret + '.' }, over: true };\n  }\n  const hint = guess < state.secret ? 'Higher.' : 'Lower.';\n  return { state: { ...state, tries }, show: { message: hint + ' ' + tries + ' left.' } };\n}\n",
};
