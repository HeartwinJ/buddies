import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { RoomSettings } from './RoomSettings.tsx';
import { ConfirmHost } from './Confirm.tsx';
import { fakeNet, makeRoom, resetFakeNet } from '../test/fakeNet.ts';
import { hello, resetCall, view } from '../test/fakeCall.ts';
import { leftRoom } from '../call/store.ts';
import { renderWithTheme } from '../test/render.tsx';
import type { RoomView } from '../../../shared/protocol.ts';

beforeEach(() => resetFakeNet());

const ui = (room: RoomView) => (
  <>
    <RoomSettings room={room} />
    <ConfirmHost />
  </>
);
const manage = { blocked: [], muted: [] };

async function open(room = makeRoom({ manage })) {
  const user = userEvent.setup();
  const utils = renderWithTheme(ui(room));
  await user.click(screen.getByRole('button', { name: 'Room settings' }));
  await screen.findByRole('dialog', { name: 'Room settings' });
  return { user, show: (r: RoomView) => utils.rerender(ui(r)) };
}

describe('RoomSettings', () => {
  it('is not there for members, and goes away when you stop managing the room', async () => {
    const { show } = await open();
    show(makeRoom());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Room settings' })).not.toBeInTheDocument();
    // Getting the role back doesn't reopen it.
    show(makeRoom({ manage }));
    expect(screen.getByRole('button', { name: 'Room settings' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('locks, and shows the room’s state', async () => {
    const { user, show } = await open();
    const lock = screen.getByRole('switch', { name: 'Lock room' });
    expect(lock).not.toBeChecked();
    await user.click(lock);
    expect(fakeNet.updateRoom).toHaveBeenCalledWith({ locked: true });
    show(makeRoom({ manage, locked: true }));
    expect(lock).toBeChecked();
  });

  it('sets who can chat', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('radio', { name: 'Hosts only' }));
    expect(fakeNet.updateRoom).toHaveBeenCalledWith({ chatMode: 'hosts' });
  });

  it('lists blocked people with a way to unblock them', async () => {
    const { user, show } = await open();
    expect(screen.getByText('Nobody is blocked.')).toBeInTheDocument();
    show(makeRoom({ manage: { blocked: [{ id: 'p9', name: 'Zed' }], muted: [] } }));
    expect(screen.getByRole('listitem')).toHaveTextContent('Zed');
    await user.click(screen.getByRole('button', { name: 'Unblock Zed' }));
    expect(fakeNet.unblock).toHaveBeenCalledWith('p9');
  });

  it('lets the host demote or block a co-host who is away', async () => {
    const { user, show } = await open();
    expect(screen.queryByText('Co-hosts who are away')).not.toBeInTheDocument();
    show(makeRoom({ manage: { ...manage, awayCoHosts: [{ id: 'p8', name: 'Yan' }] } }));
    expect(screen.getByRole('list', { name: 'Co-hosts who are away' })).toHaveTextContent('Yan');
    await user.click(screen.getByRole('button', { name: 'Remove Yan as co-host' }));
    expect(fakeNet.setCoHost).toHaveBeenCalledWith('p8', false);
    await user.click(screen.getByRole('button', { name: 'Block Yan' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Block Yan?' })).getByRole('button', { name: 'Cancel' }));
    expect(fakeNet.kick).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Block Yan' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Block Yan?' })).getByRole('button', { name: 'Block' }));
    expect(fakeNet.kick).toHaveBeenCalledWith('p8', true);
  });

  it('Close room asks first; Escape there keeps the panel open', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Close room' }));
    await screen.findByRole('dialog', { name: 'Close this room?' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Close this room?' })).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: 'Room settings' })).toBeInTheDocument();
    expect(fakeNet.closeRoom).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Close room' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Close this room?' })).getByRole('button', { name: 'Close room' }));
    expect(fakeNet.closeRoom).toHaveBeenCalled();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Room settings' })).not.toBeInTheDocument());
  });
});

describe('the call’s settings', () => {
  it('are only there on a server with calls', async () => {
    await open();
    expect(screen.queryByRole('switch', { name: 'Voice calls' })).not.toBeInTheDocument();
  });

  it('turn calls and guests on and off', async () => {
    resetCall();
    await hello();
    const { user } = await open();
    await user.click(screen.getByRole('switch', { name: 'Voice calls' }));
    expect(fakeNet.updateRoom).toHaveBeenLastCalledWith({ calls: false });
    await user.click(screen.getByRole('switch', { name: 'Guests can listen' }));
    expect(fakeNet.updateRoom).toHaveBeenLastCalledWith({ callGuests: false });
    await hello({ view: view([], { on: false }) });
    expect(screen.getByRole('switch', { name: 'Guests can listen' })).toBeDisabled();
    act(() => leftRoom());
  });
});
