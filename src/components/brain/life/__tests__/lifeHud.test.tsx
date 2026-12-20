import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { _resetHarvestedForTest, getHarvested, recordHarvestInBag } from '@/lib/remix/harvestedInventory';
import { _resetPlayModeForTest } from '@/lib/world/playMode';
import { _resetLifeForTest, bindLifeUser, damageLife, getLife, tickLife } from '@/lib/brain/life/lifeStore';
import { BrainLifeBar } from '../BrainLifeBar';
import { LifeBiologyCard } from '../LifeBiologyCard';
import { EatButton } from '../EatButton';
import { formatDuration } from '../lifeFormat';

beforeEach(() => {
  localStorage.clear();
  _resetLifeForTest();
  _resetHarvestedForTest();
  _resetPlayModeForTest({ online: true });
  bindLifeUser('hud-tester');
});

describe('Brain Bar', () => {
  it('shows Health, Hunger and Stamina meters with exact values', () => {
    act(() => { damageLife(200, 'shark'); });
    render(<BrainLifeBar />);
    expect(screen.getByRole('meter', { name: 'Health' }).getAttribute('aria-valuenow')).toBe('800');
    expect(screen.getByRole('meter', { name: 'Hunger' }).getAttribute('aria-valuenow')).toBe('1000');
    expect(screen.getByRole('meter', { name: 'Stamina' })).toBeTruthy();
  });

  it('turns into a spectral line for a ghost', () => {
    render(<BrainLifeBar />);
    act(() => { damageLife(5000, 'dragon'); });
    expect(screen.getByTestId('brain-life-bar').getAttribute('data-ghost')).toBe('true');
    expect(screen.queryByRole('meter')).toBeNull();
  });
});

describe('Life & Biology card', () => {
  it('lists points, the starvation countdown and swim distance', () => {
    act(() => { tickLife({ dt: 1, swimming: true, swimMetres: 1 }); });
    render(<LifeBiologyCard userId="hud-tester" />);
    expect(screen.getByText('Life & Biology')).toBeTruthy();
    expect(screen.getByText('Starving in')).toBeTruthy();
    expect(screen.getByText(/Untrained · 25 km range/)).toBeTruthy();
  });

  it('formats durations', () => {
    expect(formatDuration(37_028.6)).toBe('10 h 17 m');
    expect(formatDuration(245)).toBe('4 m 05 s');
    expect(formatDuration(0)).toBe('now');
  });
});

describe('Eat button', () => {
  it('a ghost eats harvested honey and is reborn', () => {
    recordHarvestInBag('', 'good:honey', 1);
    act(() => { damageLife(5000, 'shark'); });
    render(<EatButton foodId="honey" label="honey" held={1} />);
    fireEvent.click(screen.getByTestId('eat-honey'));
    expect(getLife().ghost).toBe(false);
    expect(getHarvested('good:honey')).toBe(0);
  });

  it('is hidden for raw food while alive, and disabled for a meal on a full belly', () => {
    const { container } = render(<EatButton foodId="honey" label="honey" held={3} />);
    expect(container.innerHTML).toBe('');
    render(<EatButton foodId="cooked_fish" label="a Grilled Fish" held={1} />);
    expect((screen.getByTestId('eat-cooked_fish') as HTMLButtonElement).disabled).toBe(true);
  });
});
