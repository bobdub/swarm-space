import type { Line } from './wire';

/** Swarm Browser says where the node is reached (desktop/src/osNode.cjs). */
const ASK = '/?local=node';

/** Where the lines to SwarmOS's node start, or null while it doesn't answer. */
export async function nodeAddress(): Promise<string | null> {
  try {
    const res = await fetch(ASK, { cache: 'no-store' });
    const said = res.ok ? ((await res.json()) as { url?: unknown } | null) : null;
    return typeof said?.url === 'string' ? said.url : null;
  } catch { return null; }
}

/** One line to the node: a message is one thing said. What is said before it is open waits. */
export function lineTo(address: string, what: 'storage' | 'local' | 'mesh'): Line {
  const socket = new WebSocket(`${address}/${what}`);
  let waiting: string[] | null = [];
  socket.addEventListener('open', () => {
    for (const text of waiting ?? []) socket.send(text);
    waiting = null;
  });
  return {
    send: (text) => { if (waiting) waiting.push(text); else if (socket.readyState === WebSocket.OPEN) socket.send(text); },
    onText: (listener) => socket.addEventListener('message', (event: MessageEvent<string>) => listener(event.data)),
    onEnd: (listener) => socket.addEventListener('close', listener),
  };
}
