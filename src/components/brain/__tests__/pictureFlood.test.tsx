/** One person can't fill Brain Chat with pictures, whichever release they use. */
import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { BRAIN_ROOM_ID } from '@/lib/chat/networkChatRoom';
import { composeLine } from '@/lib/chat/pictures/pictureLine';
import { openDB } from '@/lib/store';
import { networkNow } from '@/lib/time/networkClock';

const error = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error }) }));
vi.mock('@/hooks/useAuth', () => { const user = { id: 'me', username: 'me' }; return { useAuth: () => ({ user }) }; });
vi.mock('@/hooks/useStreaming', () => ({ useStreaming: () => ({ activeRoom: null, promoteRoomToPost: vi.fn() }) }));
vi.mock('@/contexts/P2PContext', () => ({
  useP2PContext: () => ({ blocklist: [], getPeerId: () => 'peer-me', broadcastPost: vi.fn(), announceContent: vi.fn(), blockPeer: vi.fn(), unblockPeer: vi.fn() }),
}));
vi.mock('@/components/chat/ChatPictures', () => ({
  ChatPictures: ({ pictures }: { pictures: { hash: string }[] }) => <>{pictures.map((p) => <i key={p.hash} data-testid="picture" />)}</>,
}));

import { BrainChatPanel } from '../BrainChatPanel';

let made = 0;
const pictures = (count: number) => Array.from({ length: count }, () => (
  { hash: (++made).toString(16).padStart(64, '0'), key: 'k'.repeat(43), type: 'png' as const, width: 40, height: 30 }));
const from = (who: string, n: number, words = '') => ({
  id: `${who}-${n}`, author: who, authorId: who, peerId: who === 'me' ? undefined : `peer-${who}`, ts: networkNow() - 60_000 + n, text: composeLine(words, pictures(4)),
});
const show = (lines: ReturnType<typeof from>[], roomId = BRAIN_ROOM_ID) => {
  const onSend = vi.fn();
  render(<MemoryRouter><BrainChatPanel lines={lines} onSend={onSend} variant="embedded" roomId={roomId} /></MemoryRouter>);
  return onSend;
};

beforeEach(() => {
  error.mockClear();
  vi.stubGlobal('createImageBitmap', async () => ({ width: 40, height: 30, close() {} }));
  URL.createObjectURL = vi.fn(() => 'blob:picture');
  URL.revokeObjectURL = vi.fn();
});

// The panel starts opening the database; opened after the last test, it would look for a window that is gone.
afterAll(async () => { await openDB(); });

it('folds a flood into one row, and shows it when asked', () => {
  show([1, 2, 3, 4, 5].map((n) => from('pat', n)));
  expect(screen.getAllByTestId('picture')).toHaveLength(12);
  expect(screen.getByText('posted 8 more pictures in a short time.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Show' }));
  expect(screen.getAllByTestId('picture')).toHaveLength(20);
});

it('folds a flood sent under your own name', () => {
  show([1, 2, 3, 4].map((n) => ({ ...from('me', n), peerId: 'peer-bo' })));
  expect(screen.getAllByTestId('picture')).toHaveLength(12);
});

it('never hides the words that came with a picture', () => {
  show([...[1, 2, 3].map((n) => from('cy', n)), from('cy', 4, 'help, is anyone there?')]);
  expect(screen.getByText('help, is anyone there?')).toBeInTheDocument();
  expect(screen.getAllByTestId('picture')).toHaveLength(12);
  expect(screen.getByRole('button', { name: 'Show 4 pictures' })).toBeInTheDocument();
});

it('leaves other chats alone', () => {
  show([1, 2, 3, 4].map((n) => from('pat', n)), 'brain-project-1');
  expect(screen.getAllByTestId('picture')).toHaveLength(16);
});

it('holds your own back with the reason, and still sends words', async () => {
  const onSend = show([1, 2, 3].map((n) => from('me', n)));
  const box = screen.getByRole('textbox');
  fireEvent.change(screen.getByTestId('chat-picture-input'), { target: { files: [new File([new TextEncoder().encode('GIF89a1')], 'a.gif', { type: 'image/gif' })] } });
  await waitFor(() => expect(screen.getByAltText('Picture to send')).toBeInTheDocument());
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(onSend).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledWith(expect.stringContaining('12 pictures from one person in 5 minutes'));
  fireEvent.click(screen.getByRole('button', { name: 'Remove picture' }));
  fireEvent.change(box, { target: { value: 'sorry' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(onSend).toHaveBeenCalledWith('sorry', undefined);
});
