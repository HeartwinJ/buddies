import { useState } from 'react';
import { Button, Menu, UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconLogout, IconShieldLock, IconUserCircle } from '@tabler/icons-react';
import { errorText, signOut, useAccount } from '../../account.ts';
import { navigate, toast } from '../../ui.ts';
import { PlayerAvatar } from '../PlayerAvatar.tsx';
import { AccountDialog } from './AccountDialog.tsx';
import { SignInDialog } from './SignInDialog.tsx';

/**
 * "Sign in", or your account's menu once you are. Renders nothing on a server without accounts. In a room it's a row
 * at the bottom of the People tab, and the admin page opens in a new tab so you don't leave the game.
 */
export function AccountMenu({ inRoom = false }: { inRoom?: boolean }) {
  const { accounts, user } = useAccount();
  const [signingIn, setSigningIn] = useState(false);
  const [account, setAccount] = useState(false);
  // Signed in or out, perhaps from another tab: a dialog about before must not stay, or come back later.
  const who = user?.username ?? '';
  const [shownFor, setShownFor] = useState(who);
  if (who !== shownFor) {
    setShownFor(who);
    setSigningIn(false);
    setAccount(false);
  }
  if (!accounts) return null;

  const leave = async () => {
    const r = await signOut();
    toast(r.ok ? 'You’re signed out' : errorText(r), r.ok ? 'info' : 'error');
  };

  const guest = (
    <Button variant="subtle" color="gray" size={inRoom ? 'xs' : 'sm'} onClick={() => setSigningIn(true)}>
      Sign in
    </Button>
  );
  const menu = user && (
    // Fixed for the same reason as PersonMenu's: it sits in the drawer on phones.
    <Menu position={inRoom ? 'top-end' : 'bottom-end'} width={200} shadow="md" floatingStrategy="fixed">
      <Menu.Target>
        <UnstyledButton className="acct-button" aria-label={`Account: ${user.username}`}>
          {!inRoom && <PlayerAvatar name={user.username} color="var(--accent)" size={28} />}
          <span className="ellipsis">{user.username}</span>
          <IconChevronDown size={14} />
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item leftSection={<IconUserCircle size={16} />} onClick={() => setAccount(true)}>
          Your account
        </Menu.Item>
        {user.owner &&
          (inRoom ? (
            <Menu.Item leftSection={<IconShieldLock size={16} />} component="a" href="/admin" target="_blank">
              Admin
            </Menu.Item>
          ) : (
            <Menu.Item leftSection={<IconShieldLock size={16} />} onClick={() => navigate('/admin')}>
              Admin
            </Menu.Item>
          ))}
        <Menu.Divider />
        <Menu.Item leftSection={<IconLogout size={16} />} onClick={() => void leave()}>
          Sign out
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );

  return (
    <>
      {inRoom ? (
        <div className="room-account">
          <span>{user ? 'Signed in as' : 'You’re playing as a guest'}</span>
          {menu ?? guest}
        </div>
      ) : (
        menu ?? guest
      )}
      <SignInDialog opened={signingIn} onClose={() => setSigningIn(false)} />
      <AccountDialog key={who} opened={account} onClose={() => setAccount(false)} />
    </>
  );
}
