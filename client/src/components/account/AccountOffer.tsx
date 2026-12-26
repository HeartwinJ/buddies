import { useEffect, useState } from 'react';
import { Button, Modal } from '@mantine/core';
import { acceptInvite, useAccount } from '../../account.ts';
import { getName, socket } from '../../net.ts';
import { NewAccountForm } from './NewAccountForm.tsx';
import { usernameFrom } from './fields.tsx';

type Offer = { by: string; token: string };

/** Asks a guest to make an account when the owner of this server invites them from a room. They keep their place in it. */
export function AccountOffer() {
  const { user } = useAccount();
  const [offer, setOffer] = useState<Offer | null>(null);
  useEffect(() => {
    const show = (o: Offer) => setOffer(o);
    socket.on('account:offered', show);
    return () => void socket.off('account:offered', show);
  }, []);
  // Signed in, perhaps from another tab: it must not come back after signing out.
  useEffect(() => {
    if (user) setOffer(null);
  }, [user]);
  if (!offer || user) return null;
  const close = () => setOffer(null);
  return (
    // It can turn up in the middle of a game, so a stray click or key must neither close it nor type into it.
    <Modal opened onClose={close} title="Create an account?" centered radius="xl" size="sm" zIndex={300} closeOnClickOutside={false} closeOnEscape={false}>
      <div className="stack">
        <p className="form-note" tabIndex={-1} data-autofocus style={{ outline: 'none' }}>
          <strong>{offer.by}</strong> invited you to create an account here. You’ll be able to sign in on all your devices, and you keep your place in the room.
        </p>
        <NewAccountForm key={offer.token} name={usernameFrom(getName())} autoFocus={false} create={(username, password) => acceptInvite(offer.token, username, password)} onDone={close} />
        <Button variant="subtle" color="gray" onClick={close}>
          Not now
        </Button>
      </div>
    </Modal>
  );
}
