/**
 * SWARM's page where SwarmOS has the engine (os/node). It starts here instead of at main.tsx (vite.config.ts, mode "swarmos"):
 * the node's storage, keys and mesh take the place of the browser's own before anything of SWARM is read, and then it is the
 * same page as everywhere. Without the node it waits, and never starts an engine of its own.
 */
import { lineTo, nodeAddress } from '@/lib/osNode/appLine';
import { remoteLocalStorage } from '@/lib/osNode/remoteLocal';
import { remoteIndexedDB } from '@/lib/osNode/remoteStorage';
import { keepKeys } from '@/lib/osNode/wire';

const TRY_AGAIN_MS = 1_000;
/** These hold what only a browser can keep: recordings as Blobs, and the handles of folders. */
const BROWSERS_OWN = new Set(['imagination-recordings', 'external-storage-handles']);

const wait = () => new Promise((resolve) => setTimeout(resolve, TRY_AGAIN_MS));
async function address(): Promise<string> {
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

async function start(): Promise<void> {
  const root = document.getElementById('root')!;
  root.textContent = 'SwarmOS is starting SWARM…';
  const at = await address();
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
  await import('./main');
}

start().catch((error) => {
  console.error('[swarmos] SWARM did not start:', error);
  void wait().then(() => location.reload());
});
