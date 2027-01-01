/** Who comes and goes is told in the chat, once it has lasted, and never in a pop-up. */
import { act, render, renderHook, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => ({ message: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/useAuth', () => { const user = { id: 'me', username: 'me' }; return { useAuth: () => ({ user }) }; });
vi.mock('@/hooks/useStreaming', () => ({ useStreaming: () => ({ activeRoom: null, promoteRoomToPost: vi.fn() }) }));
vi.mock('@/contexts/P2PContext', () => ({
  useP2PContext: () => ({ blocklist: [], getPeerId: () => 'peer-me', broadcastPost: vi.fn(), announceContent: vi.fn(), blockPeer: vi.fn(), unblockPeer: vi.fn() }),
}));

import { BrainChatPanel } from '@/components/brain/BrainChatPanel';
import { getRavenBerth } from '@/lib/raven/ship/berth';
import type { CrewMember } from '@/lib/raven/ship/crew';
import { RavenFlight } from '@/lib/raven/ship/flight';
import { useCrewWatch } from './CrewHud';

const member = (id: string, self = false): CrewMember => ({ id, self, post: null, bunk: null, ghost: false, joined: 0 });

beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); });
afterEach(() => vi.useRealTimers());

it('keeps quiet while a crewmate drops in and out, then tells the chat when they are gone', () => {
  const raven = new RavenFlight(getRavenBerth()!, () => 'me', () => 'me');
  Object.assign(raven, { self: { id: 'me', x: 0, y: 0, z: 0 } });
  let crew = [member('me', true), member('ann')];
  vi.spyOn(raven.crew, 'aboard').mockImplementation(() => crew);
  const onNews = vi.fn();
  renderHook(() => useCrewWatch(raven, onNews));
  const without = (ms: number) => { crew = crew.filter((m) => m.self); act(() => { vi.advanceTimersByTime(ms); }); };
  for (let i = 0; i < 10; i++) {
    without(3000);
    crew = [...crew, member('ann')];
    act(() => { vi.advanceTimersByTime(3000); });
  }
  expect(onNews).not.toHaveBeenCalled();
  without(6000);
  expect(onNews.mock.calls).toEqual([['Someone left the ship.']]);
  expect(toast.message).not.toHaveBeenCalled();
});

it('shows the ship’s news among the chat lines', () => {
  vi.useRealTimers();
  const line = { id: 'n1', author: 'The Raven', text: 'Ann left the ship.', ts: 1, systemNotice: 'crew' as const };
  render(<MemoryRouter><BrainChatPanel lines={[line]} onSend={vi.fn()} variant="embedded" roomId="brain" /></MemoryRouter>);
  expect(screen.getByText('Ann left the ship.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Update Now' })).toBeNull();
});
