/**
 * SWARM's page where SwarmOS has the engine (os/node). It starts here instead of at main.tsx (vite.config.ts, mode "swarmos"):
 * the node's storage, keys and mesh take the place of the browser's own before anything of SWARM is read, and then it is the
 * same page as everywhere. Without the node it waits, and never starts an engine of its own.
 */
import { lineTo, nodeAddress, tellNode, type NodeAddress } from '@/lib/osNode/appLine';
import { move, type OpenKeys } from '@/lib/osNode/move';
import { keepInLocal, remoteLocalStorage } from '@/lib/osNode/remoteLocal';
import { remoteIndexedDB } from '@/lib/osNode/remoteStorage';
import { keepKeys } from '@/lib/osNode/wire';

const TRY_AGAIN_MS = 1_000;
/** These hold what only a browser can keep: recordings as Blobs, and the handles of folders. */
const BROWSERS_OWN = new Set(['imagination-recordings', 'external-storage-handles']);

const wait = () => new Promise((resolve) => setTimeout(resolve, TRY_AGAIN_MS));
async function address(): Promise<NodeAddress> {
  for (;;) {
    const found = await nodeAddress();
    if (found) return found;
    await wait();
  }
}

/** The node's databases, and the browser's own for the few that have to stay in it. */
function bothDatabases(own: IDBFactory, node: IDBFactory): IDBFactory {
  const of = (name: string) => (BROWSERS_OWN.has(name) ? own : node);
  return {
    open: (name: string, version?: number) => of(name).open(name, version),
    deleteDatabase: (name: string) => of(name).deleteDatabase(name),
    databases: async () => [...await node.databases(), ...(await own.databases()).filter(({ name }) => name && BROWSERS_OWN.has(name))],
    cmp: (a: unknown, b: unknown) => own.cmp(a, b),
  };
}

/** Chromium writes a closed key out in the page's history entry, and only Swarm Browser can read that (desktop/src/closedKeys.cjs). */
const openKeys: OpenKeys = async (keys) => {
  const word = `keys-${crypto.randomUUID()}`;
  history.replaceState({ word, keys }, '');
  try {
    const said = await tellNode({ keys: keys.length, word }) as { keys?: { format: 'raw' | 'pkcs8'; bytes: string }[] } | null;
    return (said?.keys ?? []).map(({ format, bytes }) => ({ format, bytes: Uint8Array.from(atob(bytes), (each) => each.charCodeAt(0)) }));
  } finally { history.replaceState(null, ''); }
};

/** What the person chose to share while no window is open: the browser's as long as the account moves, and the node's after that. */
async function sharing(choice?: object): Promise<{ on: unknown; speed: unknown; data: unknown } | null> {
  const res = await fetch('/?local=sharing', choice ? { method: 'POST', body: JSON.stringify(choice) } : { cache: 'no-store' });
  return res.ok ? res.json() : null;
}

/** The person said yes to having the account in SwarmOS. Then this page brings it there, and comes back as the node's window. */
async function bring(url: string, root: HTMLElement): Promise<void> {
  const show = (...lines: string[]) => root.replaceChildren(...lines.map((text) => Object.assign(document.createElement('p'), { textContent: text })));
  Object.assign(root.style, { display: 'grid', placeContent: 'center', minHeight: '100vh', padding: '2rem', textAlign: 'center' });
  show('Your account is moving to SwarmOS…');
  // One tab does it. The others come after it, and find it done.
  await navigator.locks.request('swarmos-move', async () => {
    if (!(await nodeAddress())?.moving) return;
    try {
      const records = await move({ databases: indexedDB, local: localStorage }, {
        databases: remoteIndexedDB(lineTo(url, 'storage')),
        keepLocal: (entries) => keepInLocal(lineTo(url, 'local'), entries),
      }, {
        stays: BROWSERS_OWN,
        openKeys,
        tell: (share) => show(`Your account is moving to SwarmOS: ${Math.floor(share * 100)}%`, 'Leave the computer on. What the browser has stays as it is.'),
      });
      const chosen = await sharing();
      if (!await tellNode({ moved: records })) throw new Error('SwarmOS did not take it');
      if (chosen) await sharing({ on: chosen.on, speed: chosen.speed, data: chosen.data }).catch(() => null);
    } catch (error) {
      console.error('[swarmos] The account was not moved:', error);
      await tellNode({ moved: null });
      show('Your account could not be moved to SwarmOS, and nothing has changed.', error instanceof Error ? error.message : '');
      const button = root.appendChild(Object.assign(document.createElement('button'), { textContent: 'Go on in Swarm Browser', autofocus: true }));
      await new Promise((resolve) => button.addEventListener('click', resolve, { once: true }));
    }
  });
  location.reload();
}

async function start(): Promise<void> {
  const root = document.getElementById('root')!;
  root.textContent = 'SwarmOS is starting SWARM…';
  // SWARM's own colors come with the rest of it. Until then this is the only text on a dark page.
  root.style.color = '#f3f1fa';
  const { url: at, moving } = await address();
  if (moving) return bring(at, root);
  const put = (name: string, value: unknown) => Object.defineProperty(window, name, { value, configurable: true });

  keepKeys();
  const storage = lineTo(at, 'storage');
  put('indexedDB', bothDatabases(window.indexedDB, remoteIndexedDB(storage)));
  put('localStorage', await remoteLocalStorage(lineTo(at, 'local')));
  // These read both as soon as they are loaded.
  const { setSwarmMesh } = await import('@/lib/p2p/swarmMesh.standalone');
  const { remoteMesh } = await import('@/lib/osNode/remoteMesh');
  setSwarmMesh(await remoteMesh(lineTo(at, 'mesh')));

  // The node was stopped, or a new version takes its place. Nothing here can be stored until it is back, and then as a new page.
  storage.onEnd(() => { void address().then(() => location.reload()); });
  root.textContent = '';
  root.style.color = '';
  await import('./main');
}

start().catch((error) => {
  console.error('[swarmos] SWARM did not start:', error);
  void wait().then(() => location.reload());
});
