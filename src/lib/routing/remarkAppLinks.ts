import { webLinkOf } from './appLink';

interface Node { type: string; value?: string; url?: string; children?: Node[] }

const APP_LINK = /swarm:\/\/home(?![\w.~-])(?:[/?#][^\s<>"]*)?(?<![.,;:!?'")\]}])/gi;

function pieces(text: string): Node[] {
  const out: Node[] = [];
  let at = 0;
  for (const match of text.matchAll(APP_LINK)) {
    if (match.index > at) out.push({ type: 'text', value: text.slice(at, match.index) });
    // The https form, because Markdown drops addresses of kinds it doesn't know. SwarmLink opens it in the app.
    out.push({ type: 'link', url: webLinkOf(match[0]), children: [{ type: 'text', value: match[0] }] });
    at = match.index + match[0].length;
  }
  if (at < text.length) out.push({ type: 'text', value: text.slice(at) });
  return out;
}

function visit(node: Node): void {
  if (!node.children || node.type === 'link' || node.type === 'linkReference') return;
  node.children = node.children.flatMap((child) => {
    if (child.type === 'text' && child.value) return pieces(child.value);
    visit(child);
    return [child];
  });
}

/** Makes bare swarm:// links in chat Markdown clickable, as remark-gfm does for https. Code stays as typed. */
export function remarkAppLinks() {
  return visit;
}
