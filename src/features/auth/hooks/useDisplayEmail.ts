import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../../infrastructure/local-store/db';
import { useAuth } from '../AuthProvider';

const DOTS = '••••';

/**
 * Google-style partial mask: keeps the first character of the local part and
 * domain (plus the TLD) so the user can still recognize which account they're
 * signed in to — e.g. `john.doe@gmail.com` → `j••••@g••••.com`.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return email;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const tldAt = domain.lastIndexOf('.');
  const maskedDomain =
    tldAt > 0 ? domain.slice(0, 1) + DOTS + domain.slice(tldAt) : domain.slice(0, 1) + DOTS;
  return `${local.slice(0, 1)}${DOTS}@${maskedDomain}`;
}

/**
 * The signed-in email safe to render in the UI. Returns null for anonymous
 * sessions and a partially masked address when the profile's `hideEmail`
 * flag is enabled, so every surface masks the address identically.
 */
export function useDisplayEmail(): string | null {
  const { email } = useAuth();
  const profile = useLiveQuery(() => db.profile.get('self'), []);
  if (!email) return null;
  return profile?.hideEmail ? maskEmail(email) : email;
}
