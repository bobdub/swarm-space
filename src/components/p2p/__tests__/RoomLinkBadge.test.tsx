import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RoomLinkBadge } from '../RoomLinkBadge';

const link = (state: 'direct' | 'wait' | 'fallback', hasCarrier = true, rttMs: number | null = null) =>
  ({ peerId: 'peer-x', state, hasCarrier, rttMs, metric: null, seenBy: [] });

describe('RoomLinkBadge', () => {
  it.each([
    [link('direct', true, 24), 'Direct · 24 ms'],
    [link('wait'), 'Stabilizing'],
    [link('fallback'), 'Via peer'],
    [link('fallback', false), 'No link'],
  ])('names the link state', (l, text) => {
    render(<RoomLinkBadge link={l} />);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('shows nothing for someone who is not in the room', () => {
    const { container } = render(<RoomLinkBadge link={undefined} />);
    expect(container.innerHTML).toBe('');
  });
});
