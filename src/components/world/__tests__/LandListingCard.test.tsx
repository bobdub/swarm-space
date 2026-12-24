import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { LandListing } from '@/lib/world/landListings';
import { ListingCard } from '../LandListingCard';

const listing: LandListing = {
  type: 'land_listing', id: 'l1', sellerId: 'seller', signerPublicKey: 'k', signature: 's', priceSwarm: 42, marketSwarm: 6,
  createdAt: 1, expiresAt: 2, blocks: [{ cx: 400, cz: 400, title: 't' }, { cx: 401, cz: 400, title: 't' }],
};
const onBuy = vi.fn(), onCancel = vi.fn();
const show = (over: Partial<Parameters<typeof ListingCard>[0]> = {}) => render(
  <ListingCard as="div" listing={listing} distance={Infinity} currency="SWARM" rate={200} mine={false} busy={false} onBuy={onBuy} onCancel={onCancel} {...over} />,
);
beforeEach(() => { onBuy.mockClear(); onCancel.mockClear(); });

describe('land for sale', () => {
  it('shows the asking price beside the market price, and buys with one press', () => {
    show();
    expect(screen.getByTestId('land-listing').textContent).toMatch(/Market price .* SWARM/);
    expect(screen.getByTestId('land-buy').textContent).toBe('Buy · 42 SWARM');
    fireEvent.click(screen.getByTestId('land-buy'));
    expect(onBuy).toHaveBeenCalledTimes(1);
  });

  it('shows Credits at the live rate, and waits for it', () => {
    const { unmount } = show({ currency: 'CREDITS' });
    expect(screen.getByTestId('land-buy').textContent).toBe('Buy · 8,400 Credits');
    unmount();
    show({ currency: 'CREDITS', rate: null });
    expect((screen.getByTestId('land-buy') as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers the seller only to stop selling', () => {
    show({ mine: true });
    expect(screen.queryByTestId('land-buy')).toBeNull();
    fireEvent.click(screen.getByTestId('land-cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
