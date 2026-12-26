import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Index from '@/pages/Index';
import { MobileNav } from '../MobileNav';

const session = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/hooks/useSession', () => ({ useSession: () => session.value }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: session.value.user, isLoading: session.value.status === 'unknown' }),
}));
vi.mock('@/contexts/PreviewContext', () => ({ usePreview: () => ({ isPreviewMode: false }) }));
vi.mock('@/components/TopNavigationBar', () => ({ TopNavigationBar: () => null }));
vi.mock('@/components/HeroSection', () => ({ HeroSection: () => <h1>Visitors' page</h1> }));
vi.mock('@/components/onboarding/SignupWizard', () => ({ SignupWizard: () => null }));
vi.mock('@/components/onboarding/SwarmApprovalCard', () => ({ SwarmApprovalCard: () => null }));

const show = (page: JSX.Element) => render(<MemoryRouter>{page}</MemoryRouter>);
beforeEach(() => { session.value = { status: 'unknown', user: null, storageUnavailable: false, choices: null }; });
afterEach(cleanup);

it('never calls somebody a guest while their account is opening', () => {
  show(<MobileNav />);
  fireEvent.click(screen.getByRole('button', { name: /open menu/i }));
  expect(screen.getByText('Opening your account…')).toBeTruthy();
  expect(screen.queryByText('Guest')).toBeNull();
  expect(screen.queryByText('Not signed in')).toBeNull();
});

it('holds the visitors\' page back until it is known who is here', () => {
  show(<Index />);
  expect(screen.queryByText("Visitors' page")).toBeNull();
  expect(screen.getByRole('status', { name: 'Opening your account' })).toBeTruthy();
  cleanup();
  session.value = { ...session.value, status: 'signed-out' };
  show(<Index />);
  expect(screen.getByText("Visitors' page")).toBeTruthy();
});
