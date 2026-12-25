import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DragonMasterBar } from '../DragonMasterBar';

it('holds back a danger scene until the waiting 10 is answered', () => {
  const onScene = vi.fn();
  const onNarrate = vi.fn();
  const bar = (asks: Array<{ id: string; who: string; toward: 'up' }>) => (
    <DragonMasterBar
      isDm seatFree={false} phase="live" canPost saves={[]} asks={asks}
      dangers={[{ id: 'bo', who: 'Bo', level: 45 }]}
      onScene={onScene} onNarrate={onNarrate} onRule={vi.fn()} onClaim={vi.fn()} onStart={vi.fn()}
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
