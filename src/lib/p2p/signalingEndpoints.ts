/**
 * PeerJS signaling endpoint list with ordered failover.
 *
 * Every node walks the same ordered list, so when the first server refuses or
 * throttles sockets, nodes converge on the same next server instead of
 * splitting into separate signaling namespaces. Signaling servers do not share
 * peer registries: a fallback only helps peers that fail over to it too.
 *
 * Configure extra servers (e.g. a self-hosted PeerServer) with:
 *   VITE_PEERJS_ENDPOINTS='[{"host":"peer.example.org","port":443,"secure":true,"path":"/"}]'
 * or the single-server shorthand VITE_PEERJS_HOST / _PORT / _SECURE / _PATH.
 * PeerJS Cloud stays in the list as the shared last resort.
 */
export interface SignalingEndpoint {
  id: string;
  label: string;
  host: string;
  port: number;
  secure: boolean;
  path: string;
}

export const PEERJS_CLOUD_ENDPOINT: SignalingEndpoint = {
  id: 'peerjs-cloud',
  label: 'PeerJS Cloud',
  host: '0.peerjs.com',
  port: 443,
  secure: true,
  path: '/',
};

type EnvShape = Record<string, string | boolean | undefined>;

function toBool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return fallback;
  if (/^(1|true|yes)$/i.test(value.trim())) return true;
  if (/^(0|false|no)$/i.test(value.trim())) return false;
  return fallback;
}

export function normalizeEndpoint(raw: unknown, index = 0): SignalingEndpoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const host = typeof record.host === 'string' ? record.host.trim() : '';
  if (!host || /[\s/]/.test(host)) return null;
  const secure = toBool(record.secure, true);
  const portNum = Number(record.port);
  const port = Number.isInteger(portNum) && portNum > 0 && portNum < 65536 ? portNum : secure ? 443 : 80;
  const pathRaw = typeof record.path === 'string' && record.path.trim() ? record.path.trim() : '/';
  const path = pathRaw.startsWith('/') ? pathRaw : `/${pathRaw}`;
  const id = typeof record.id === 'string' && record.id.trim() ? record.id.trim() : `env-${index}-${host}`;
  const label = typeof record.label === 'string' && record.label.trim() ? record.label.trim() : host;
  return { id, label, host, port, secure, path };
}

/** Configured endpoints first, PeerJS Cloud last; duplicates (same host/port/path) removed. */
export function resolveSignalingEndpoints(env: EnvShape = {}): SignalingEndpoint[] {
  const list: SignalingEndpoint[] = [];
  const rawList = env.VITE_PEERJS_ENDPOINTS;
  if (typeof rawList === 'string' && rawList.trim()) {
    try {
      const parsed: unknown = JSON.parse(rawList);
      (Array.isArray(parsed) ? parsed : [parsed]).forEach((item, i) => {
        const endpoint = normalizeEndpoint(item, i);
        if (endpoint) list.push(endpoint);
      });
    } catch {
      console.warn('[Signaling] Ignoring unparseable VITE_PEERJS_ENDPOINTS');
    }
  }
  if (typeof env.VITE_PEERJS_HOST === 'string' && env.VITE_PEERJS_HOST.trim()) {
    const endpoint = normalizeEndpoint({
      id: 'env-primary',
      host: env.VITE_PEERJS_HOST,
      port: env.VITE_PEERJS_PORT,
      secure: env.VITE_PEERJS_SECURE,
      path: env.VITE_PEERJS_PATH,
      label: env.VITE_PEERJS_LABEL,
    });
    if (endpoint) list.push(endpoint);
  }
  list.push(PEERJS_CLOUD_ENDPOINT);
  const seen = new Set<string>();
  return list.filter(e => {
    const key = `${e.host}:${e.port}${e.path}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The signaling server inside Swarm Browser, or null in any other browser.
 * It finds other Swarm Browsers on the same network, so people near each other
 * still meet when no server on the internet answers. The app sets the port
 * (`desktop/src/nearby/index.cjs`, `mobile/.../MainActivity.java`) and serves
 * only this device, on its own loopback address.
 */
export function nearbyEndpoint(): SignalingEndpoint | null {
  const port = (globalThis as { swarmNearbyPort?: unknown }).swarmNearbyPort;
  if (typeof port !== 'number' || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
  return { id: 'nearby', label: 'Nearby devices', host: '127.0.0.1', port, secure: false, path: '/' };
}

/** Whether a signaling server answers again. PeerJS servers offer this address to every site. */
export async function signalingAnswers(endpoint: SignalingEndpoint): Promise<boolean> {
  const { host, port, secure, path } = endpoint;
  try {
    const res = await fetch(`${secure ? 'https' : 'http'}://${host}:${port}${path.replace(/\/*$/, '/')}peerjs/id?ts=${Date.now()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Ordered failover: stay on an endpoint while it works, move to the next one
 * after `failuresBeforeSwitch` consecutive init failures, and wrap around.
 * A successful open resets the failure count but keeps the current endpoint.
 * The nearby endpoint, when there is one, comes last: it reaches only this
 * network, so the mesh leaves it (`goHome`) as soon as a shared server answers.
 */
export class SignalingEndpointRotation {
  private index = 0;
  private failures = 0;

  constructor(
    private readonly endpoints: SignalingEndpoint[],
    private readonly failuresBeforeSwitch = 2,
    private readonly nearby: () => SignalingEndpoint | null = nearbyEndpoint,
  ) {
    if (endpoints.length === 0) throw new Error('At least one signaling endpoint is required');
  }

  private all(): SignalingEndpoint[] {
    const nearby = this.nearby();
    return nearby ? [...this.endpoints, nearby] : this.endpoints;
  }

  current(): SignalingEndpoint { return this.all()[this.index] ?? this.endpoints[0]; }

  /** The first shared server: where everyone meets when it is up. */
  home(): SignalingEndpoint { return this.endpoints[0]; }

  isNearby(): boolean { return this.current().id === 'nearby'; }

  get size(): number { return this.all().length; }

  /** Returns true when this failure moved to a different endpoint. */
  reportFailure(): boolean {
    this.failures += 1;
    const { size } = this;
    if (size < 2 || this.failures < this.failuresBeforeSwitch) return false;
    this.failures = 0;
    this.index = (this.index + 1) % size;
    return true;
  }

  reportSuccess(): void { this.failures = 0; }

  goHome(): void {
    this.index = 0;
    this.failures = 0;
  }
}
