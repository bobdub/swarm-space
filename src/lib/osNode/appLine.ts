import type { Line } from './wire';

/** Swarm Browser says where the node is reached (desktop/src/osNode.cjs). */
const ASK = '/?local=node';

/** Where the lines to SwarmOS's node start. `moving`: it takes over what the browser has, and is on SWARM only after that (move.ts). */
export interface NodeAddress { url: string; moving: boolean }

/** Null while the node doesn't answer. */
export async function nodeAddress(): Promise<NodeAddress | null> {
  try {
    const res = await fetch(ASK, { cache: 'no-store' });
    const said = res.ok ? ((await res.json()) as { url?: unknown; moving?: unknown } | null) : null;
    return typeof said?.url === 'string' ? { url: said.url, moving: said.moving === true } : null;
  } catch { return null; }
}

/** Says something to the node that only Swarm Browser passes on, and gives back the answer, or null when it was not heard. */
export async function tellNode(body: object): Promise<unknown> {
  const res = await fetch(ASK, { method: 'POST', body: JSON.stringify(body) });
  return res.ok ? res.json() : null;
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
