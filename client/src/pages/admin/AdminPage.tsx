import { lazy, Suspense, useEffect, useState } from 'react';
import { Button, Loader } from '@mantine/core';
import { useAccount } from '../../account.ts';
import { navigate } from '../../ui.ts';
import { Centered } from '../../components/Centered.tsx';
import { SignInDialog } from '../../components/account/SignInDialog.tsx';

// Only the owner's browser loads it.
const Admin = lazy(() => import('./Admin.tsx'));

const loading = (
  <Centered>
    <Loader size="sm" />
  </Centered>
);

/** /admin: the admin page for the owner, a plain refusal for everyone else. The server checks every request again. */
export function AdminPage() {
  const { accounts, user } = useAccount();
  const [signingIn, setSigningIn] = useState(false);
  useEffect(() => {
    document.title = 'Admin · Buddies';
    return () => {
      document.title = 'Buddies';
    };
  }, []);
  if (accounts === null) return loading;
  if (user?.owner)
    return (
      <Suspense fallback={loading}>
        <Admin />
      </Suspense>
    );
  const canSignIn = accounts && !user;
  return (
    <Centered>
      <h2>This page is for the owner</h2>
      <p className="muted">Only whoever runs this server can open it.</p>
      {canSignIn && (
        <Button size="md" fullWidth onClick={() => setSigningIn(true)}>
          Sign in
        </Button>
      )}
      <Button size="md" fullWidth variant={canSignIn ? 'default' : 'filled'} onClick={() => navigate('/')}>
        Home
      </Button>
      <SignInDialog opened={signingIn} onClose={() => setSigningIn(false)} />
    </Centered>
  );
}
