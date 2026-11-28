import { useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { useAuth } from '../AuthProvider';
import { isSupabaseConfigured } from '../../../infrastructure/supabase/client';
import { ACCENT_PALETTE } from '../../../shared/constants/config';

export function ResetPasswordScreen() {
  const { mode, updatePassword, signOut } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await updatePassword(password);
      await signOut();
      setDone(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? 'This reset link is invalid or has expired. Request a new one.'
          : 'Could not update password'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen place-items-center p-6">
      <div className="panel w-full max-w-sm p-7">
        <div className="mb-1 flex items-center gap-2.5">
          <div
            className="grid h-9 w-9 place-items-center rounded-xl text-[calc(15px_*_var(--font-scale,_1))] font-bold text-[#101116]"
            style={{
              background: `linear-gradient(135deg, ${ACCENT_PALETTE[0]}, ${ACCENT_PALETTE[4]})`,
            }}
          >
            K
          </div>
          <div>
            <h1 className="text-[calc(17px_*_var(--font-scale,_1))] font-semibold leading-tight">
              Keeper
            </h1>
            <p className="text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]">
              your space on the web
            </p>
          </div>
        </div>
        <p className="mb-5 mt-3 text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
          Choose a new password for your account.
        </p>

        {mode === 'loading' ? (
          <p className="flex items-center gap-2 text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
            <Loader2 size={14} className="animate-spin" /> Verifying reset link…
          </p>
        ) : done ? (
          <div className="flex flex-col gap-3">
            <p className="flex items-center gap-2 text-[calc(13px_*_var(--font-scale,_1))] text-[var(--ok)]">
              <CheckCircle2 size={15} /> Password updated. You have been signed out — sign in with
              your new password.
            </p>
            <a className="btn primary" href="/">
              Back to Keeper
            </a>
          </div>
        ) : mode === 'authenticated' && isSupabaseConfigured ? (
          <form onSubmit={submit} className="flex flex-col gap-3">
            <div>
              <label className="label-text" htmlFor="reset-pass">
                New password
              </label>
              <input
                id="reset-pass"
                type="password"
                required
                minLength={6}
                className="input-field"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
              />
            </div>
            <div>
              <label className="label-text" htmlFor="reset-confirm">
                Confirm password
              </label>
              <input
                id="reset-confirm"
                type="password"
                required
                minLength={6}
                className="input-field"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
              />
            </div>
            {error && (
              <p className="text-[calc(12px_*_var(--font-scale,_1))] text-[var(--danger)]">
                {error}
              </p>
            )}
            <button type="submit" className="btn primary" disabled={busy}>
              {busy && <Loader2 size={14} className="animate-spin" />}
              Update password
            </button>
          </form>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
              This reset link is invalid or has expired. Request a new one from the sign-in screen.
            </p>
            <a className="btn" href="/">
              Back to sign in
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
