import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const supportVaultFile = vi.fn(async () => ({ coinId: 'coin-abcdef123456' }));
const burnVaultContent = vi.fn(async () => ({ contentHash: 'h1', localCopyReleased: true }));

vi.mock('@/lib/blockchain/mediaCoinWrapSweep', () => ({ supportVaultFile }));
vi.mock('@/lib/blockchain/burnVault', () => ({ burnVaultContent }));
vi.mock('../VaultMediaViewerDialog', () => ({ VaultMediaViewerDialog: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import { PeerVaultFileRow } from '../PeerVaultFileRow';

describe('PeerVaultFileRow', () => {
  beforeEach(() => { supportVaultFile.mockClear(); burnVaultContent.mockClear(); });

  it('shows a held file as Held and supports it only when asked', async () => {
    const onChanged = vi.fn();
    render(<PeerVaultFileRow peerId="p1" hash="h1" name="song.mp3" size={2048} status="held" onChanged={onChanged} />);
    expect(screen.getByTestId('peer-vault-file-status').textContent).toBe('Held');
    expect(screen.queryByText(/free mined SWARM coin/i)).toBeNull();
    expect(supportVaultFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Support/ }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(supportVaultFile).toHaveBeenCalledTimes(1);
    expect(supportVaultFile).toHaveBeenCalledWith('p1', 'h1');
  });

  it('offers no Support on a file that is already on a coin', () => {
    render(<PeerVaultFileRow peerId="p1" hash="h1" size={10} coinId="c1" status="coin" onChanged={() => {}} />);
    expect(screen.queryByRole('button', { name: /Support/ })).toBeNull();
    expect(screen.getByRole('button', { name: /View/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Download/ })).toBeTruthy();
  });

  it('burns only after a second, confirming press', async () => {
    const onChanged = vi.fn();
    render(<PeerVaultFileRow peerId="p1" hash="h1" size={10} status="held" onChanged={onChanged} />);
    fireEvent.click(screen.getByRole('button', { name: 'Burn' }));
    expect(burnVaultContent).not.toHaveBeenCalled();
    expect(screen.getByText(/No coin is used or moved/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm burn' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(burnVaultContent).toHaveBeenCalledWith('p1', 'h1');
  });
});
