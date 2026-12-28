import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DragonMasterBar } from '../DragonMasterBar';

it('holds back a danger scene until the waiting 10 is answered', () => {
  const onScene = vi.fn();
  const onNarrate = vi.fn();
  const bar = (asks: Array<{ id: string; who: string; toward: 'up' }>) => (
    <DragonMasterBar
      isDm seatFree={false} seating={false} phase="live" canPost saves={[]} asks={asks}
      dangers={[{ id: 'bo', who: 'Bo', level: 45 }]}
      onScene={onScene} onNarrate={onNarrate} onRule={vi.fn()} onClaim={vi.fn()} onLeave={vi.fn()} onStart={vi.fn()}
      onEnd={vi.fn()} onSave={vi.fn()} onResume={vi.fn()} onPassDanger={vi.fn()}
    />
  );
  const { rerender } = render(bar([{ id: 'asha', who: 'Asha', toward: 'up' }]));
  const box = screen.getByRole('textbox');
  fireEvent.change(box, { target: { value: 'A wyrm wakes.' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  fireEvent.submit(box.closest('form')!);
  expect(screen.queryByText('Skip')).toBeNull();
  expect(onScene).not.toHaveBeenCalled();
  expect(onNarrate).not.toHaveBeenCalled();

  // The draft waits, and goes to the danger once it is on screen.
  rerender(bar([]));
  expect(screen.getByText('Skip')).toBeTruthy();
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(onScene).toHaveBeenCalledWith('bo', 'A wyrm wakes.');
});

describe('around a game', () => {
  const bar = (over: Partial<Parameters<typeof DragonMasterBar>[0]>) => (
    <DragonMasterBar
      isDm={false} seatFree seating={false} phase="waiting" canPost saves={[]} asks={[]} dangers={[]}
      onScene={vi.fn()} onNarrate={vi.fn()} onRule={vi.fn()} onClaim={vi.fn()} onLeave={vi.fn()} onStart={vi.fn()}
      onEnd={vi.fn()} onSave={vi.fn()} onResume={vi.fn()} onPassDanger={vi.fn()} {...over}
    />
  );
  const button = (name: string) => screen.queryByRole('button', { name });

  it('never asks someone who entered as Dragon Master to choose it again', () => {
    const { rerender } = render(bar({ seating: true }));
    expect(button('Become Dragon-Master')).toBeNull();
    expect(screen.getByRole('status')).toBeInTheDocument();
    rerender(bar({}));
    expect(button('Become Dragon-Master')).toBeInTheDocument();
  });

  it('offers everyone the way out once the game is over', () => {
    const onLeave = vi.fn();
    const { rerender } = render(bar({ phase: 'ended', seatFree: false, onLeave }));
    fireEvent.click(button('Leave')!);
    rerender(bar({ phase: 'ended', isDm: true, onLeave }));
    fireEvent.click(button('Leave')!);
    expect(onLeave).toHaveBeenCalledTimes(2);
    rerender(bar({ phase: 'live', isDm: true, onLeave }));
    expect(button('Leave')).toBeNull();
  });
});
