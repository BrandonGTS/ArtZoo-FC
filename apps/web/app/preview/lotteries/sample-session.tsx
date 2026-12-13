'use client';
import { useState, type ReactNode } from 'react';
import { AuthStoreContext } from '../../../components/auth-session-context';
import { createAuthStore } from '../../../components/auth-session-store';
import { usePreviewIdentity } from '../profile/preview-identity';

// Shared lottery components select their local sample paths when there is no API user.
// Never copy the site's cookies, session or account actions into a simulated identity.
export default function SampleSession({ children }: { children: ReactNode }) {
  const { viewer, setLogged } = usePreviewIdentity();
  const [store] = useState(() => {
    const sample = {
      user: null,
      expiresAt: null,
      capabilities: { manageInvitations: false, manageMembership: false }
    };
    const store = createAuthStore({ session: async () => sample, avatar: async () => null });
    store.seed(sample);
    return store;
  });
  return (
    <AuthStoreContext.Provider
      key={viewer}
      value={{
        store,
        refresh: store.refresh,
        passwordResetCompleted: store.refresh,
        openLogin: () => setLogged(true),
        logout: async () => {
          setLogged(false);
          return true;
        }
      }}
    >
      {children}
    </AuthStoreContext.Provider>
  );
}
