import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AccountChoiceDialog } from './AccountChoiceDialog';

const mocks = vi.hoisted(() => ({ session: {} as Record<string, unknown>, enter: vi.fn(), refresh: vi.fn(), guest: vi.fn(), dismiss: vi.fn() }));
vi.mock('@/hooks/useSession', () => ({ useSession: () => mocks.session }));
vi.mock('@/lib/session/enterAccount', () => ({ enterAccount: mocks.enter }));
vi.mock('@/lib/session/refreshAfterMerge', () => ({ refreshIdentity: mocks.refresh }));
vi.mock('@/lib/session/sessionStore', () => ({ continueAsGuest: mocks.guest, dismissChoices: mocks.dismiss }));

const choices = ['mike', 'anna'].map((id) => ({ user: { id, username: id }, original: false }));
const open = (path = '/') => render(<MemoryRouter initialEntries={[path]}><AccountChoiceDialog /></MemoryRouter>);

beforeEach(() => {
  mocks.session = { user: null, choices };
  mocks.enter.mockReset().mockImplementation(async ({ user }) => user);
  mocks.refresh.mockReset(); mocks.guest.mockReset(); mocks.dismiss.mockReset();
});
afterEach(cleanup);

it('shows nothing without a question, or on the sign-in page', () => {
  open('/auth');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  mocks.session = { user: null, choices: null };
  open();
  expect(screen.queryByRole('alertdialog')).toBeNull();
});

it('continues with the account that was picked', async () => {
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Continue as anna' }));
  await waitFor(() => expect(mocks.enter).toHaveBeenCalledWith(choices[1]));
  expect(mocks.refresh).not.toHaveBeenCalled();
});

it('loads the page again when a guest becomes a member', async () => {
  mocks.session = { user: { id: 'g', _guest: true }, choices };
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Continue as mike' }));
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
});

it('offers no guest access while this chain has an account', () => {
  open();
  expect(screen.queryByRole('button', { name: 'Continue as guest' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
  expect(mocks.dismiss).toHaveBeenCalled();
});

it('lets the person be a guest beside an account of the original chain', () => {
  mocks.session = { user: null, choices: choices.map((choice) => ({ ...choice, original: true })) };
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Continue as guest' }));
  expect(mocks.guest).toHaveBeenCalled();
});
