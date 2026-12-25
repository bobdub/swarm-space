import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { saveReport, type AutoTestReport } from '@/lib/guardrails/autoTest';
import { getLoadingChainConfig, LOADING_CHAIN_STORAGE_KEY } from '@/lib/guardrails/config';
import { LoadingChainEditor } from '../LoadingChainEditor';

vi.mock('../guardrails/AutoTestScene', () => ({ default: () => null }));

const report: AutoTestReport = {
  at: 1, baseline: 0.95, baselineFps: 60,
  stages: [{
    id: 'brain-sync', level: 'heavy', strain: 0.9, minFps: 12, freezeMs: 900,
    loopLagMs: 850, heapPressure: 0.4, recoveryMs: 3000,
  }],
};

beforeEach(() => localStorage.clear());

describe('Browser Guardrails settings', () => {
  it('lists both pinned points first, as they really start, and neither can move', () => {
    render(<LoadingChainEditor />);
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items[0]).toContain('1. Local first');
    expect(items[1]).toContain('2. Mesh / P2P sync');
    expect(screen.getAllByText('pinned')).toHaveLength(2);
    const up = screen.getByRole('button', { name: 'Move Mesh / P2P sync up' });
    const firstFree = screen.getByRole('button', { name: 'Move Brain / Infinity up' });
    expect((up as HTMLButtonElement).disabled).toBe(true);
    expect((firstFree as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Move Brain / Infinity down' }));
    expect(getLoadingChainConfig().order.slice(0, 4)).toEqual(['local', 'mesh', 'brain-game', 'brain']);
  });

  it('changes nothing until the recommendation is accepted', () => {
    saveReport(report);
    render(<LoadingChainEditor />);
    const test = within(screen.getByRole('region', { name: 'Auto-test' }));
    expect(test.getByText('Heavy spike')).toBeTruthy();
    expect(test.getByText(/Biggest slowdown/).textContent).toContain('Brain syncing');
    expect(localStorage.getItem(LOADING_CHAIN_STORAGE_KEY)).toBeNull();

    fireEvent.click(test.getByRole('button', { name: 'Apply recommended' }));
    const saved = getLoadingChainConfig();
    expect(saved.order[saved.order.length - 1]).toBe('brain-game');
    expect(saved.minQ?.['brain-game']).toBe(0.5);
    expect(test.getByText(/Saved on this device/)).toBeTruthy();
    expect(screen.getByText(/below 0\.50/)).toBeTruthy();
  });
});
