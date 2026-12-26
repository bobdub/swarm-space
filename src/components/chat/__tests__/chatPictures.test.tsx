import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MeetingChat } from '@/components/meeting/MeetingChat';
import { splitLine } from '@/lib/chat/pictures/pictureLine';
import { hasPicture } from '@/lib/chat/pictures/pictureStore';
import type { RoomChatMessage } from '@/lib/streaming/webrtcSignalingBridge.standalone';

const error = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error }) }));

const gif = (name: string) => new File([new TextEncoder().encode(`GIF89a${name}`)], name, { type: 'image/gif' });
let room = 0;
const show = (onSend = vi.fn(), messages: RoomChatMessage[] = []) => {
  render(<MemoryRouter><MeetingChat roomId={`r${room++}`} messages={messages} selfUserId="me" onSend={onSend} /></MemoryRouter>);
  return onSend;
};
const pick = (...files: File[]) => fireEvent.change(screen.getByTestId('chat-picture-input'), { target: { files } });

beforeEach(() => {
  error.mockClear();
  vi.stubGlobal('createImageBitmap', async () => ({ width: 40, height: 30, close() {} }));
  URL.createObjectURL = vi.fn(() => 'blob:picture');
  URL.revokeObjectURL = vi.fn();
});

describe('pictures in chat', () => {
  it('sends picked pictures with the words, and shows them in the log', async () => {
    const onSend = show();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    pick(gif('one.gif'), gif('two.gif'));
    await waitFor(() => expect(screen.getAllByAltText('Picture to send')).toHaveLength(2));
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove picture' })[0]!);
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'my cat' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const text = onSend.mock.calls[0]![0] as string;
    const { words, pictures } = splitLine(text);
    expect(words).toBe('my cat');
    expect(pictures).toHaveLength(1);
    expect(await hasPicture(pictures[0]!.hash)).toBe(true);
    expect(screen.queryByAltText('Picture to send')).toBeNull();

    show(vi.fn(), [{ id: '1', roomId: 'r', senderPeerId: 'peer-1', senderUsername: 'Ada', text: `line\u0001${text}`, ts: 1 }]);
    expect(await screen.findByAltText('Picture from Ada')).toBeInTheDocument();
    expect(screen.getByText('my cat')).toBeInTheDocument();
  });

  it('takes a pasted picture but leaves pasted words alone', async () => {
    show();
    const box = screen.getByLabelText('Message');
    fireEvent.paste(box, { clipboardData: { types: ['text/plain', 'Files'], files: [gif('a.gif')] } });
    fireEvent.paste(box, { clipboardData: { types: ['Files'], files: [gif('b.gif')] } });
    await waitFor(() => expect(screen.getAllByAltText('Picture to send')).toHaveLength(1));
  });

  it('says why a file or a fifth picture was left out', async () => {
    show();
    pick(new File(['hello'], 'notes.png', { type: 'image/png' }));
    await waitFor(() => expect(error).toHaveBeenCalledWith(expect.stringContaining('notes.png can\'t be sent')));
    pick(...[1, 2, 3, 4, 5].map((n) => gif(`${n}.gif`)));
    await waitFor(() => expect(error).toHaveBeenCalledWith('One message holds up to 4 pictures.'));
    await waitFor(() => expect(screen.getAllByAltText('Picture to send')).toHaveLength(4));
  });
});
