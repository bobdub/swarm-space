import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ user: null as { id: string; displayName: string } | null }));
vi.mock('@/lib/auth', async (original) => ({
  ...(await original<object>()),
  createLocalAccount: async () => (session.user = { id: 'new-member', displayName: 'Newcomer' }),
  getCachedPrivateKey: async () => null,
  getStoredAccounts: async () => [],
}));
vi.mock('@/hooks/useSession', () => ({ useSession: () => ({ user: session.user, status: session.user ? 'signed-in' : 'signed-out' }) }));
vi.mock('@/hooks/useAuthReady', () => ({ useAuthReady: () => ({ user: session.user, isReady: true }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: session.user }) }));
vi.mock('@/contexts/PreviewContext', () => ({ usePreview: () => ({ isPreviewMode: false, pendingReferral: null, processReferralAfterSignup: async () => {} }) }));
vi.mock('@/components/TopNavigationBar', () => ({ TopNavigationBar: () => null }));
vi.mock('@/components/HeroSection', () => ({ HeroSection: () => null }));
vi.mock('@/components/onboarding/SwarmApprovalCard', () => ({ SwarmApprovalCard: () => null }));

import Auth from '@/pages/Auth';
import Index from '@/pages/Index';
import Welcome from '@/pages/Welcome';

const open = (address: string) => {
  window.history.replaceState({}, '', address);
  render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/" element={<Index />} />
        <Route path="/auth" element={<Auth />} />
        <Route path="/welcome" element={<Welcome />} />
        <Route path="*" element={<p>somewhere else</p>} />
      </Routes>
    </MemoryRouter>,
  );
};

const toTheTerms = () => {
  fireEvent.change(screen.getByLabelText('Username *'), { target: { value: 'newcomer' } });
  fireEvent.change(screen.getByLabelText('Display Name *'), { target: { value: 'Newcomer' } });
  fireEvent.change(screen.getByLabelText('Password *'), { target: { value: 'a long password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
};
const accept = () => screen.getByRole('button', { name: /accept & create/i });

describe('signing up', () => {
  // A browser lays the terms out taller than their box; jsdom gives every size as 0.
  let tall = 0;
  beforeEach(() => {
    session.user = null;
    tall = 0;
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => tall);
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); window.history.replaceState({}, '', '/'); });

  it('shows the terms formatted, and says why the button is grey', () => {
    tall = 5_000;
    open('/auth?signup=1');
    toTheTerms();
    const terms = screen.getByRole('region', { name: 'Terms of Service text' });
    expect(terms.querySelectorAll('h2').length).toBeGreaterThan(5);
    expect(terms.querySelector('strong')).toBeTruthy();
    expect(terms.querySelector('li')).toBeTruthy();
    expect(terms.textContent).not.toMatch(/\*\*|\]\(|^#/m);

    expect(accept()).toBeDisabled();
    expect(accept()).toHaveAccessibleDescription(/scroll to the end/i);
    tall = 0;
    fireEvent.scroll(terms);
    expect(accept()).toHaveAccessibleDescription(/tick both boxes/i);
    const [read, storage] = screen.getAllByRole('checkbox');
    fireEvent.click(read);
    expect(accept()).toHaveAccessibleDescription(/tick the other box/i);
    fireEvent.click(storage);
    expect(accept()).toBeEnabled();
  });

  const signUp = async () => {
    toTheTerms();
    for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
    fireEvent.click(accept());
  };

  it('lands on the same three first steps from the front page and from the sign-in page', async () => {
    for (const address of ['/', '/auth?signup=1']) {
      session.user = null;
      open(address);
      if (address === '/') fireEvent.click(screen.getByRole('button', { name: 'Get Started' }));
      await signUp();
      expect(await screen.findByText('Welcome, Newcomer')).toBeTruthy();
      expect(screen.getByRole('link', { name: /make a post/i })).toHaveAttribute('href', '/create');
      expect(screen.getByRole('link', { name: /make a page/i })).toHaveAttribute('href', '/sites/edit');
      fireEvent.click(screen.getByRole('button', { name: /start a project/i }));
      expect(await screen.findByText('Create New Project')).toBeTruthy();
      cleanup();
    }
  });

  it('goes on to the page somebody was on their way to', async () => {
    open('/auth?signup=1&redirect=/explore');
    await signUp();
    await waitFor(() => expect(screen.getByText('somewhere else')).toBeTruthy());
  });
});
