import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/components/av/TileVideo', () => ({
  TileVideo: ({ stream }: { stream: { id: string } }) => <div data-testid={`video-${stream.id}`} />,
}));

import { PlayerRail, type RailPlayer } from '../PlayerRail';

const player = (id: string, isSelf = false): RailPlayer => ({
  person: { id, name: id, isSelf, muted: false, camera: { id: `${id}-cam` } as unknown as MediaStream, screen: null },
  character: null,
  isDm: false,
});

it("hides another player's camera at the table and shows it again", () => {
  render(<PlayerRail players={[player('me', true), player('ivy')]} openId={null} onOpen={() => {}} onWatch={() => {}} />);
  expect(screen.queryByRole('button', { name: "Hide me's camera" })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: "Hide ivy's camera" }));
  expect(screen.queryByTestId('video-ivy-cam')).toBeNull();
  expect(screen.getByTestId('video-me-cam')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: "Show ivy's camera" }));
  expect(screen.getByTestId('video-ivy-cam')).toBeTruthy();
});
