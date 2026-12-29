import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

let locked = false;
vi.mock('@/hooks/useGlobalChat', () => ({ useWalletManuallyLocked: () => locked }));
vi.mock('@/components/Avatar', () => ({ Avatar: () => null }));
vi.mock('@/components/chat/DirectMessageUnlockGate', () => ({ DirectMessageUnlockGate: () => <p>Unlock your wallet</p> }));

import { MeetingInvite, inviteLine } from '../MeetingInvite';
import type { MeetingDirectState } from '../MeetingDirect';
import type { DirectMessenger } from '@/lib/chat/directMessages';

const URL = 'https://swarm.example/meetings/tea/peer-host';
const peer = (peerId: string, displayName: string, here: boolean) => ({ peerId, userId: `user-${peerId}`, displayName, namespace: '#abcd', unread: 0, here });

type Listener = (e: { type: 'status'; record: { id: string; status: string } }) => void;

/** A messenger whose sends end as the given statuses, one after another. */
function messengerEnding(...statuses: Array<string | null>) {
  const listeners = new Set<Listener>();
  const tell = (status: string) => listeners.forEach((l) => l({ type: 'status', record: { id: 'm1', status } }));
  const send = vi.fn(async () => {
    const status = statuses.shift();
    if (!status) return null;
    tell(status);
    return { id: 'm1' };
  });
  const retry = vi.fn(async () => { const status = statuses.shift(); if (status) tell(status); });
  const subscribe = (l: Listener) => { listeners.add(l); return () => { listeners.delete(l); }; };
  return { send, retry, subscribe };
}

function directWith(messenger: object, peers = [peer('peer-ann', 'Ann', false), peer('peer-bo', 'Bo', true)]): MeetingDirectState {
  return {
    messenger: messenger as unknown as DirectMessenger,
    peers, unread: 0, shown: false, setShown: () => {}, picked: null, setPicked: () => {},
  };
}

const openDialog = () => { fireEvent.click(screen.getByRole('button', { name: 'Invite' })); };

beforeEach(() => { locked = false; });

describe('inviting to a meeting by private message', () => {
  it('sends the link to someone connected who is not in the meeting yet', async () => {
    const { send, ...rest } = messengerEnding('sent');
    render(<MeetingInvite title="Tea" url={URL} direct={directWith({ send, ...rest })} />);
    openDialog();
    // Bo is already here, so only Ann is offered.
    expect(screen.queryByRole('button', { name: 'Send invite to Bo' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send invite to Ann' }));
    expect(send).toHaveBeenCalledWith('peer-ann', inviteLine('Tea', URL));
    expect(await screen.findByRole('button', { name: 'Invite sent to Ann' })).toBeDisabled();
  });

  it('says so when no session could be made, and lets them try again', async () => {
    render(<MeetingInvite title="Tea" url={URL} direct={directWith(messengerEnding(null))} />);
    openDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Send invite to Ann' }));
    expect(await screen.findByText('Could not be sent. Try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send invite to Ann' })).toBeEnabled();
  });

  it('does not call a line sent that never left the device, and re-sends that same line', async () => {
    const messenger = messengerEnding('failed', 'sent');
    render(<MeetingInvite title="Tea" url={URL} direct={directWith(messenger)} />);
    openDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Send invite to Ann' }));
    expect(await screen.findByText('Could not be sent. Try again.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send invite to Ann' }));
    expect(await screen.findByRole('button', { name: 'Invite sent to Ann' })).toBeDisabled();
    expect(messenger.send).toHaveBeenCalledTimes(1);
    expect(messenger.retry).toHaveBeenCalledWith('m1');
  });

  it('asks for the wallet instead of listing people while it is locked', async () => {
    locked = true;
    render(<MeetingInvite title="Tea" url={URL} direct={directWith(messengerEnding())} />);
    openDialog();
    expect(screen.getByText('Unlock your wallet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send invite to Ann' })).toBeNull();
  });

  it('offers a guest, who has no direct messages, only the link', async () => {
    const direct = { ...directWith(messengerEnding()), messenger: null };
    render(<MeetingInvite title="Tea" url={URL} direct={direct} />);
    openDialog();
    expect(screen.getByRole('button', { name: 'Copy invite link' })).toBeInTheDocument();
    expect(screen.queryByText('Send it in a private message')).toBeNull();
  });

  it('says when everybody connected is already in the meeting', async () => {
    render(<MeetingInvite title="Tea" url={URL} direct={directWith(vi.fn(), [peer('peer-bo', 'Bo', true)])} />);
    openDialog();
    expect(screen.getByText('Everybody you are connected to is already here.')).toBeInTheDocument();
  });
});
