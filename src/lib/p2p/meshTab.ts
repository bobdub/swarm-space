/**
 * One browser has one node id, so only one of its tabs can be on the mesh.
 * A bot's tab has an id of its own, so the lock is named after the id.
 * The tab that is holds a Web Lock; the others learn at once that they are
 * not, wait in line for when it closes, and can take over when asked to.
 * The browser frees the lock when a tab closes or crashes.
 */
export const MESH_TAB_LOCK = 'swarm-mesh-tab';
/** A page being reloaded frees its lock a moment after the new one asks. */
export const MESH_TAB_WAIT_MS = 1_000;

type Hold = 'none' | 'asking' | 'mine' | 'elsewhere';
interface MeshTabEvents {
  /** Another tab took over: leave the mesh. */
  onLost: () => void;
  /** The other tab closed or left the mesh: it is this tab's turn. */
  onFree: () => void;
}

export class MeshTab {
  private hold: Hold = 'none';
  /** Bumped whenever an earlier request stops counting. */
  private turn = 0;
  private letGo: (() => void) | null = null;
  private queued: AbortController | null = null;
  private asking: Promise<boolean> | null = null;
  private listeners = new Set<() => void>();

  constructor(
    private events: MeshTabEvents,
    private nodeId: () => string,
    private locks: LockManager | undefined = typeof navigator === 'undefined' ? undefined : navigator.locks,
  ) {}

  /** True when this tab may be on the mesh. Browsers without Web Locks always may. */
  claim(): Promise<boolean> {
    if (!this.locks || this.hold === 'mine') return Promise.resolve(true);
    if (this.hold === 'elsewhere') return Promise.resolve(false);
    if (!this.asking) {
      const asking = new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => { this.set('elsewhere'); resolve(false); }, MESH_TAB_WAIT_MS);
        this.set('asking');
        this.request(
          (first) => { clearTimeout(timer); if (first) resolve(true); else this.events.onFree(); },
          () => { clearTimeout(timer); resolve(false); },
        );
      }).finally(() => { if (this.asking === asking) this.asking = null; });
      this.asking = asking;
    }
    return this.asking;
  }

  /** The person chose this tab: the one on the mesh leaves it. */
  async take(): Promise<boolean> {
    if (!this.locks || this.hold === 'mine') return true;
    this.drop();
    return new Promise<boolean>((resolve) => this.request(() => resolve(true), () => resolve(false), true));
  }

  /** This tab leaves the mesh, or stops waiting for it. */
  release(): void {
    this.drop();
    this.set('none');
  }

  isElsewhere(): boolean { return this.hold === 'elsewhere'; }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private drop(): void {
    this.turn++;
    this.asking = null;
    this.queued?.abort();
    this.queued = null;
    this.letGo?.();
    this.letGo = null;
  }

  private request(granted: (first: boolean) => void, gaveUp: () => void, steal = false): void {
    const turn = ++this.turn;
    const mine = () => turn === this.turn;
    const abort = steal ? null : new AbortController();
    this.queued = abort;
    let held = false;
    this.locks!.request(`${MESH_TAB_LOCK}:${this.nodeId()}`, steal ? { steal: true } : { signal: abort!.signal }, () => {
      if (!mine()) return undefined;
      held = true;
      this.queued = null;
      const first = this.hold !== 'elsewhere' || steal;
      const until = new Promise<void>((resolve) => { this.letGo = resolve; });
      this.set('mine');
      granted(first);
      return until;
    }).catch((error) => {
      if (!mine()) { gaveUp(); return; }
      if (!held) {
        // Locks refused here (some private windows): work as a browser without them.
        console.warn('[MeshTab] Web Locks unavailable:', error);
        this.locks = undefined;
        this.set('mine');
        granted(true);
        return;
      }
      this.letGo = null;
      this.set('elsewhere');
      this.events.onLost();
      // Back in line, for when the other tab closes.
      this.request(() => this.events.onFree(), () => {});
    });
  }

  private set(hold: Hold): void {
    if (this.hold === hold) return;
    this.hold = hold;
    for (const listener of this.listeners) { try { listener(); } catch { /* ignore */ } }
  }
}
