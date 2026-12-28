import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AgentMark } from '@/components/agents/AgentMark';
import { InviteBotPanel } from '@/components/agents/InviteBotPanel';
import { HotBoxButton } from '@/components/hotbox/HotBoxButton';
import { approveAsk, arrive, confirmAsk, listAgents, removeAgent } from '@/lib/agents/agentStore';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';
import { listShares } from '@/lib/hotbox/hotboxStore';
import { saveDraft } from '@/lib/sites/siteDrafts';

const session = vi.hoisted(() => ({ user: null as { id: string; username: string; publicKey: string; keys: CryptoKeyPair } | null }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => session.user }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: session.user, isLoading: false }) }));
vi.mock('@/contexts/P2PContext', () => ({ useP2PContext: () => ({ isEnabled: true, isConnecting: false, enable: async () => {} }) }));
vi.mock('@/lib/p2p/identityProof', async (original) => ({
  ...(await original<typeof import('@/lib/p2p/identityProof')>()),
  proveAs: async (_userId: string, text: string, signedAt: string) => {
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, session.user!.keys.privateKey, new TextEncoder().encode(`${text}\n${signedAt}`));
    return { publicKey: session.user!.publicKey, signedAt, signature: arrayBufferToBase64(signature) };
  },
}));

const PAGE = '11111111-1111-4111-8111-111111111111';
const copied = vi.fn(async (_text: string) => undefined);
const show = (what: JSX.Element) => render(<MemoryRouter>{what}</MemoryRouter>);

beforeEach(async () => {
  copied.mockClear();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copied } });
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('spki', keys.publicKey));
  session.user = { id: await computeUserId(publicKey), username: 'bob', publicKey, keys };
});
afterEach(async () => {
  cleanup();
  for (const { id } of await listAgents()) await removeAgent(id);
});

it('names a bot, copies its invite, approves a session with a code and revokes it', async () => {
  show(<InviteBotPanel />);
  fireEvent.change(screen.getByLabelText('Bot name'), { target: { value: 'Claude' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create and copy invite' }));
  await screen.findByText('Not paired');
  await waitFor(() => expect(copied).toHaveBeenCalledTimes(1));
  const [bot] = await listAgents();
  expect(copied.mock.calls[0][0]).toContain(`#bot=${bot.id}&node=${bot.nodeId}&key=${bot.secret}`);

  await arrive(bot.id, 'session-key');
  fireEvent.click(await screen.findByRole('button', { name: 'Approve Claude' }));
  await screen.findByText(/Give Claude this code/);
  const { code } = (await listAgents())[0].ask!;
  expect(screen.getByText(code!)).toBeTruthy();
  await confirmAsk(bot.id, 'session-key', code);
  fireEvent.click(await screen.findByRole('button', { name: 'Revoke Claude' }));
  await screen.findByText('Not paired');
});

it('offers the paired bot in one press next to the guest invite, and only the invite without one', async () => {
  await saveDraft(session.user!.id, { id: PAGE, name: 'garden', content: { title: 'Garden', html: '', css: '', js: '' }, updatedAt: 1, changed: false });
  show(<InviteBotPanel />);
  fireEvent.change(screen.getByLabelText('Bot name'), { target: { value: 'Claude' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create and copy invite' }));
  await screen.findByText('Not paired');
  cleanup();

  show(<HotBoxButton draftId={PAGE} onCreate={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'HotBox Share' }));
  expect(await screen.findByRole('button', { name: 'Create and copy invite' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Send a request/ })).toBeNull();

  const [bot] = await listAgents();
  await arrive(bot.id, 'session-key');
  await approveAsk(bot.id, 'session-key');
  await confirmAsk(bot.id, 'session-key', (await listAgents())[0].ask!.code);
  fireEvent.click(await screen.findByRole('button', { name: 'Send a request to Claude to edit this page with them' }));
  await waitFor(async () => expect(await listShares()).toMatchObject([{ draftId: PAGE, agent: bot.id, grant: { bot: 'session-key' } }]));
  expect(screen.getByRole('button', { name: 'Create and copy invite' })).toBeTruthy();
});

it('marks what a bot wrote with its caretaker, and nothing that only claims to be one', async () => {
  const { makeAgentTag } = await import('@/lib/agents/agentVouch');
  const tag = (await makeAgentTag('feedfacefeedface', { id: session.user!.id, name: 'bob' }))!;
  show(<AgentMark author="feedfacefeedface" tag={tag} />);
  expect((await screen.findByRole('link', { name: 'Agent · via @bob' })).getAttribute('href')).toBe(`/u/${session.user!.id}`);
  cleanup();
  show(<><AgentMark author="0123456789abcdef" tag={tag} /><AgentMark author="feedfacefeedface" tag={undefined} /></>);
  await new Promise((resolve) => setTimeout(resolve));
  expect(screen.queryByRole('link')).toBeNull();
});
