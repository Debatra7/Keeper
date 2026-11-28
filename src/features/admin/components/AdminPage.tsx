import { useEffect, useState } from 'react';
import { AdminAuth } from './AdminAuth';
import { AdminDashboard } from './AdminDashboard';
import { clearAdminSession, getAdminSessionRemainingMs, isAdminAuthenticated } from '../service';

export function AdminPage({ onExit }: { onExit: () => void }) {
  const [authed, setAuthed] = useState<boolean>(() => isAdminAuthenticated());

  const endAdminSession = () => {
    clearAdminSession();
    setAuthed(false);
  };

  useEffect(() => {
    if (!authed) return;
    const remainingMs = getAdminSessionRemainingMs();
    if (remainingMs <= 0) {
      clearAdminSession();
      setAuthed(false);
      return;
    }
    const timer = window.setTimeout(() => {
      clearAdminSession();
      setAuthed(false);
    }, remainingMs);
    return () => window.clearTimeout(timer);
  }, [authed]);

  if (!authed) {
    return <AdminAuth onSuccess={() => setAuthed(true)} onExit={onExit} />;
  }
  return <AdminDashboard onExit={onExit} onSessionEnd={endAdminSession} />;
}
