import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RelicScroll } from '../RelicScroll';
import { SONGS } from '@/lib/brain/emberIsle/emberRelics';
import { closeRelic, getRelics, openRelic } from '@/lib/brain/emberIsle/relicStore';

const songs = SONGS as Record<string, string>;
afterEach(() => { act(closeRelic); delete songs['The Kettle']; });

describe('RelicScroll', () => {
  it('is rolled up until a relic is read, then shows its poem, its author and its book', async () => {
    render(<RelicScroll />);
    expect(screen.queryByTestId('relic-scroll')).toBeNull();
    act(() => openRelic('kettle'));
    await waitFor(() => expect(screen.getByTestId('relic-poem').textContent).toContain('On the bottom level, the most inner circle'));
    expect(screen.getByText('by MindsGaming, from Embers Relics')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Read it on Wattpad' });
    expect(link.getAttribute('href')).toBe('https://www.wattpad.com/1534597481');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(screen.queryByRole('link', { name: 'Hear the song' })).toBeNull();
  });

  it('turns to the next poem of the same relic, and closes on Escape', async () => {
    render(<RelicScroll />);
    act(() => openRelic('kettle'));
    fireEvent.click(screen.getByRole('button', { name: 'The next poem' }));
    expect(screen.getByTestId('relic-title').textContent).toBe('Sticks and Stones');
    fireEvent.keyDown(screen.getByTestId('relic-scroll'), { key: 'Escape' });
    expect(getRelics().reading).toBeNull();
    expect(screen.queryByTestId('relic-scroll')).toBeNull();
  });

  it('has the way to a song once its link is there', () => {
    songs['The Kettle'] = 'https://youtu.be/abc';
    render(<RelicScroll />);
    act(() => openRelic('kettle'));
    expect(screen.getByRole('link', { name: 'Hear the song' }).getAttribute('href')).toBe('https://youtu.be/abc');
  });
});
