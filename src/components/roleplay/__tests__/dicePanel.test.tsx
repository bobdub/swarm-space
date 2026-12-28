import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DicePanel } from '../DicePanel';

const panel = (over: Partial<Parameters<typeof DicePanel>[0]> = {}) => (
  <DicePanel
    ownLog={[]} moving waiting={false} hold={null} opening={false} blocked={[]} onOpen={vi.fn()} onRoll={vi.fn()}
    abilities={[{ id: 'magic', label: 'magic', plus: 4 }, { id: 'strength', label: 'strength', plus: 6 }]}
    items={[{ id: 'Rope', label: 'Rope', plus: 3 }]}
    {...over}
  />
);

it('sends the boosts picked before a roll, for that roll only', () => {
  const onRoll = vi.fn();
  render(panel({ onRoll }));
  fireEvent.click(screen.getByRole('button', { name: /magic/ }));
  fireEvent.click(screen.getByRole('button', { name: /strength/ }));
  fireEvent.click(screen.getByRole('button', { name: /Rope/ }));
  expect(screen.getByRole('button', { name: /magic/ }).getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(screen.getByLabelText('Roll to move up'));
  expect(onRoll).toHaveBeenLastCalledWith(expect.any(Number), 'up', 'strength', 'Rope');
  fireEvent.click(screen.getByLabelText('Roll to move up'));
  expect(onRoll).toHaveBeenLastCalledWith(expect.any(Number), 'up', null, null);
});

it('waits for the turn, and rolls for the order first', () => {
  const onOpen = vi.fn();
  const { rerender } = render(panel({ hold: "Bo's turn" }));
  expect((screen.getByLabelText('Roll to move up') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText("Bo's turn")).toBeTruthy();
  rerender(panel({ opening: true, onOpen }));
  expect((screen.getByLabelText('Roll to move up') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Roll for your turn' }));
  expect(onOpen).toHaveBeenCalledWith(expect.any(Number));
});
