import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiscoveryTelemetry, type DiscoverySummary } from '../discoveryTelemetry';

describe('discovery telemetry', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('reports a burst once and counts each unavailable peer once', () => {
    const reports: DiscoverySummary[] = [];
    const telemetry = new DiscoveryTelemetry((summary) => reports.push(summary));

    telemetry.noteUnavailable('peer-a');
    telemetry.noteUnavailable('peer-a');
    telemetry.noteUnavailable('peer-b');
    telemetry.noteUnavailable('peer-c');
    vi.advanceTimersByTime(4_999);
    expect(reports).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(reports).toEqual([{ checked: 3, available: 0 }]);
  });

  it('can close a discovery pass early and starts a fresh batch afterward', () => {
    const reports: DiscoverySummary[] = [];
    const telemetry = new DiscoveryTelemetry((summary) => reports.push(summary));

    telemetry.noteUnavailable('peer-a');
    telemetry.flush();
    telemetry.flush();
    telemetry.noteUnavailable('peer-b');
    vi.runOnlyPendingTimers();

    expect(reports).toEqual([
      { checked: 1, available: 0 },
      { checked: 1, available: 0 },
    ]);
  });

  it('drops a pending batch without reporting when the mesh stops', () => {
    const report = vi.fn();
    const telemetry = new DiscoveryTelemetry(report);
    telemetry.noteUnavailable('peer-a');

    telemetry.clear();
    vi.runAllTimers();

    expect(report).not.toHaveBeenCalled();
  });
});
