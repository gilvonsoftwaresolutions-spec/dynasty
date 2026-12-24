'use client';

import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { apiUrl } from '../config/api-url';
import { createSession, type Session } from './create-session';
import type { SessionState } from './session-controller';
import { STORAGE_KEY } from './token-store';

const SessionContext = createContext<Session | null>(null);

const STARTING: SessionState = { status: 'starting' };

export function SessionProvider({
  children,
  session,
}: Readonly<{ children: React.ReactNode; session?: Session }>) {
  const [value] = useState(() => session ?? createSession({ baseUrl: apiUrl }));

  useEffect(() => {
    const { controller } = value;
    void controller.start();

    const onStorage = (event: StorageEvent) => {
      // A null key means the whole storage was cleared.
      if (event.key === STORAGE_KEY || event.key === null) controller.syncWithStore();
    };
    const onOnline = () => {
      if (controller.getState().status === 'unavailable') void controller.start();
    };
    // Roles may have changed while the person was elsewhere.
    const onFocus = () => void controller.refreshRoles();
    window.addEventListener('focus', onFocus);
    window.addEventListener('storage', onStorage);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('online', onOnline);
    };
  }, [value]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('SessionProvider is missing');
  return session;
}

export function useSessionState(): SessionState {
  const { controller } = useSession();
  // The server, and the first render in the browser, do not know who is signed in.
  return useSyncExternalStore(controller.subscribe, controller.getState, () => STARTING);
}
