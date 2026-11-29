export interface DiscoverySummary {
  checked: number;
  available: number;
}

type DiscoveryReporter = (summary: DiscoverySummary) => void;

const DEFAULT_BATCH_MS = 5_000;

function reportDiscovery(summary: DiscoverySummary): void {
  console.info(
    `[Swarming 🐝] Scouting peers: ${summary.checked} checked, ${summary.available} available, listening on signaling`,
  );
}

/** Batches routine offline-peer answers without changing any dial decision. */
export class DiscoveryTelemetry {
  private unavailablePeers = new Set<string>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly report: DiscoveryReporter = reportDiscovery,
    private readonly batchMs = DEFAULT_BATCH_MS,
  ) {}

  noteUnavailable(peerId: string): void {
    this.unavailablePeers.add(peerId);
    if (this.flushTimer !== null) return;
    this.flushTimer = setTimeout(() => this.flush(), this.batchMs);
  }

  flush(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    const checked = this.unavailablePeers.size;
    if (checked === 0) return;
    this.unavailablePeers.clear();
    this.report({ checked, available: 0 });
  }

  clear(): void {
    if (this.flushTimer !== null) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.unavailablePeers.clear();
  }
}
