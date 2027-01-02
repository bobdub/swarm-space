import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setNetworkClockOffset } from '@/lib/time/networkClock';
import { MobileNav } from '../../MobileNav';
import { EventCountdown } from '../EventCountdown';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('../../P2PStatusIndicator', () => ({ P2PStatusIndicator: () => null }));
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
beforeEach(() => { vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); setNetworkClockOffset(0); });

describe('Apps menu', () => {
  it('sits between Chat and Settings and opens its tiles', async () => {
    render(<MemoryRouter><MobileNav /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    const nav = await screen.findByRole('navigation');
    expect([...nav.children].map((c) => c.textContent)).toEqual(['Explore', 'Brain', 'Node', 'Wallet', 'Chat', 'Apps', 'Settings']);

    fireEvent.click(screen.getByRole('button', { name: 'Apps' }));
    const panel = await screen.findByRole('dialog', { name: 'Apps' });
    expect([...panel.children].map((c) => [c.textContent, c.getAttribute('href')])).toEqual([
      ['Create a Meeting Room', '/meetings'], ['RolePlay', '/roleplay'], ['Calendar', null], ['NotePad', null],
      ['Sites', '/sites'], ['Arcade', '/arcade'], ['Bounties', '/bounties'], ['Publishing Desk', null],
    ]);
  });
});

describe('Event countdown', () => {
  it('counts from the network clock, not the device clock, and turns to started', () => {
    vi.useFakeTimers();
    const real = Date.UTC(2027, 0, 1, 12);
    vi.setSystemTime(real - 3_600_000); // this device is an hour slow
    setNetworkClockOffset(3_600_000, { originSynced: true });
    render(<MemoryRouter><EventCountdown event={{ at: real + 65_000, place: { kind: 'brain' } }} /></MemoryRouter>);
    expect(screen.getByRole('timer').textContent).toBe('0Days00Hours01Min05Sec');
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(screen.getByRole('timer').textContent).toBe('0Days00Hours01Min03Sec');
    act(() => { vi.advanceTimersByTime(64_000); });
    expect(screen.queryByRole('timer')).toBeNull();
    expect(screen.getByText(/^Started/)).toBeTruthy();
  });
});
