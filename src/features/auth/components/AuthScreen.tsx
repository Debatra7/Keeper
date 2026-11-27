import { useState, type FormEvent } from 'react';
import { Globe, GitBranch, Loader2, MailCheck } from 'lucide-react';
import { useAuth } from '../AuthProvider';
import { isSupabaseConfigured } from '../../../infrastructure/supabase/client';
import { ACCENT_PALETTE } from '../../../shared/constants/config';

type Mode = 'signin' | 'signup' | 'reset';

export function AuthScreen() {
  const { signInEmail, signUpEmail, signInOAuth, requestPasswordReset } = useAuth();
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'signin') {
        await signInEmail(email, password);
      } else if (mode === 'signup') {
        await signUpEmail(email, password);
        setNotice('Account created — check your email to confirm, then sign in.');
        setMode('signin');
      } else {
        await requestPasswordReset(email);
        setNotice(`Password reset link sent to ${email}. Check your inbox.`);
        setMode('signin');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const oauth = async (p: 'google' | 'github') => {
    setBusy(true);
    setError(null);
    try {
      await signInOAuth(p);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OAuth failed');
      setBusy(false);
    }
  };

  const title =
    mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Reset password';
  const subtitle =
    mode === 'signin'
      ? 'Sign in to sync your workspace across devices and unlock cloud backups.'
      : mode === 'signup'
        ? 'Create an account to back up your workspace and sync across devices.'
        : 'Enter your email and we will send you a link to choose a new password.';

  return (
    <div className="grid min-h-screen place-items-center p-6">
      <div className="panel w-full max-w-sm p-7">
        <div className="mb-1 flex items-center gap-2.5">
          <div
            className="grid h-9 w-9 place-items-center rounded-xl text-[15px] font-bold text-[#101116]"
            style={{
              background: `linear-gradient(135deg, ${ACCENT_PALETTE[0]}, ${ACCENT_PALETTE[4]})`,
            }}
          >
            K
          </div>
          <div>
            <h1 className="text-[17px] font-semibold leading-tight">Keeper</h1>
            <p className="text-[11px] text-[var(--muted)]">your space on the web</p>
          </div>
        </div>
        <p className="mb-5 mt-3 text-[13px] text-[var(--muted)]">{subtitle}</p>

        {!isSupabaseConfigured && (
          <p className="mb-4 rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-[12px] text-amber-300">
            Supabase is not configured — set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to
            enable accounts.
          </p>
        )}

        <form onSubmit={submit} className="flex flex-col gap-3">
          <div>
            <label className="label-text" htmlFor="auth-email">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              className="input-field"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
            />
          </div>
          {mode !== 'reset' && (
            <div>
              <div className="flex items-center justify-between">
                <label className="label-text" htmlFor="auth-pass">
                  Password
                </label>
                {mode === 'signin' && (
                  <button
                    type="button"
                    className="text-[11px] text-[var(--accent)] hover:underline"
                    onClick={() => switchMode('reset')}
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                id="auth-pass"
                type="password"
                required
                minLength={6}
                className="input-field"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              />
            </div>
          )}
          {error && <p className="text-[12px] text-[var(--danger)]">{error}</p>}
          {notice && (
            <p className="flex items-center gap-1.5 text-[12px] text-[var(--ok)]">
              <MailCheck size={13} /> {notice}
            </p>
          )}
          <button type="submit" className="btn primary" disabled={busy || !isSupabaseConfigured}>
            {busy && <Loader2 size={14} className="animate-spin" />}
            {title}
          </button>
        </form>

        {mode !== 'reset' && (
          <>
            <div className="my-4 flex items-center gap-3 text-[11px] text-[var(--muted)]">
              <span className="h-px flex-1 bg-[var(--line)]" /> or{' '}
              <span className="h-px flex-1 bg-[var(--line)]" />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                className="btn"
                onClick={() => void oauth('google')}
                disabled={busy || !isSupabaseConfigured}
              >
                <Globe size={15} /> Google
              </button>
              <button
                className="btn"
                onClick={() => void oauth('github')}
                disabled={busy || !isSupabaseConfigured}
              >
                <GitBranch size={15} /> GitHub
              </button>
            </div>
          </>
        )}

        <button
          className="btn ghost mt-4 w-full text-[12px]"
          onClick={() =>
            switchMode(mode === 'signin' ? 'signup' : mode === 'signup' ? 'signin' : 'signin')
          }
        >
          {mode === 'signin'
            ? 'Need an account? Sign up'
            : mode === 'signup'
              ? 'Have an account? Sign in'
              : 'Back to sign in'}
        </button>
        <p className="mt-4 text-center text-[11px] text-[var(--muted)]">
          Anonymous mode stays local-only — your data never leaves this device until you sign in.
        </p>
      </div>
    </div>
  );
}
