import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MICROS, type VaultAsset } from '@/lib/roleplay/vaultPool';
import { MasterItemsPanel } from '../MasterItemsPanel';

const swarm: VaultAsset = { id: 'chain:SWARM', ticker: 'SWARM', total: 30 * MICROS, left: 12.5 * MICROS, step: 1 };
const credits: VaultAsset = { id: 'credits', ticker: 'Credits', total: 10 * MICROS, left: 10 * MICROS, step: MICROS };
const panel = (over: Partial<Parameters<typeof MasterItemsPanel>[0]> = {}) => (
  <MasterItemsPanel items={[{ name: 'Rope', boost: 0 }]} vault={[swarm, credits]} hasWallet live players={[{ id: 'bo', name: 'Bo', wallet: 'ready' }]}
    onDeclare={vi.fn()} onReward={vi.fn()} onGift={vi.fn(() => true)} {...over} />
);
const give = (what: string) => screen.getByRole('button', { name: `Give ${what} to Bo` });
const amount = (value: string) => fireEvent.change(screen.getByLabelText('How many'), { target: { value } });

it('gives some of the vault only once it is confirmed, for the amount and player it says', () => {
  const onGift = vi.fn(() => true);
  render(panel({ onGift }));
  amount('2.5');
  fireEvent.click(give('SWARM'));
  expect(onGift).not.toHaveBeenCalled();
  expect(screen.getByRole('group', { name: 'Confirm the gift' }).textContent).toContain('Send 2.5 SWARM to Bo');
  // Another amount is another gift.
  amount('3');
  expect(screen.queryByRole('group', { name: 'Confirm the gift' })).toBeNull();
  fireEvent.click(give('SWARM'));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(onGift).toHaveBeenCalledExactlyOnceWith('bo', 'chain:SWARM', 3 * MICROS);
  expect(screen.queryByRole('group', { name: 'Confirm the gift' })).toBeNull();
});

it('offers only amounts that can be sent', () => {
  render(panel());
  amount('2.5');
  expect(give('SWARM')).toBeEnabled();
  // Credits and the table's own items are whole.
  expect(give('Credits')).toBeDisabled();
  expect(give('Rope')).toBeDisabled();
  for (const wrong of ['13', '0', '-1', '', '0.0000001']) { amount(wrong); expect(give('SWARM')).toBeDisabled(); }
});

it('says why a player cannot be sent any, and still gives them ordinary items', () => {
  const { rerender } = render(panel({ players: [{ id: 'bo', name: 'Bo', wallet: 'guest' }] }));
  expect(screen.getByText(/Bo plays as a guest/)).toBeInTheDocument();
  expect(give('SWARM')).toBeDisabled();
  expect(give('Rope')).toBeEnabled();
  rerender(panel({ players: [{ id: 'bo', name: 'Bo', wallet: 'unknown' }] }));
  expect(screen.getByText(/not confirmed yet/)).toBeInTheDocument();
  rerender(panel({ vault: [] }));
  expect(screen.getByText(/Store rewards under Vault/)).toBeInTheDocument();
});
