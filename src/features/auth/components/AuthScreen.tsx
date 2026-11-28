import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Loader2, LockKeyhole, MailCheck } from 'lucide-react';
import { useAuth } from '../AuthProvider';
import { isSupabaseConfigured } from '../../../infrastructure/supabase/client';

type Mode = 'signin' | 'signup' | 'reset' | 'sent' | 'confirm';

export function AuthScreen() {
  const { signInEmail, signUpEmail, requestPasswordReset, resendConfirmation } = useAuth();
  const [mode, setMode] = useState<Mode>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !isSupabaseConfigured) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'reset') {
        await requestPasswordReset(email.trim());
        setMode('sent');
      } else if (mode === 'signin') {
        await signInEmail(email.trim(), password);
      } else {
        const { confirmationRequired } = await signUpEmail(
          email.trim(),
          password,
          displayName.trim() || undefined
        );
        if (confirmationRequired) {
          setMode('confirm');
        } else {
          setNotice('Account created — you are signed in.');
          switchMode('signin');
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed';
      setError(
        /email not confirmed|not confirmed/i.test(msg)
          ? 'Your email is not confirmed yet — open the confirmation link we sent you, then sign in.'
          : msg
      );
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (resending) return;
    setResending(true);
    setError(null);
    try {
      await resendConfirmation(email.trim());
      setNotice('Confirmation email resent — check your inbox.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend the email');
    } finally {
      setResending(false);
    }
  };

  const title =
    mode === 'signin'
      ? 'Welcome back'
      : mode === 'signup'
        ? 'Create your account'
        : mode === 'confirm'
          ? 'Confirm your email'
          : mode === 'reset'
            ? 'Reset your password'
            : 'Check your inbox';

  const description =
    mode === 'signin'
      ? 'Sign in to sync your workspace across devices.'
      : mode === 'signup'
        ? 'Create an account to back up your workspace and sync across devices.'
        : mode === 'confirm'
          ? `We sent a confirmation link to ${email.trim()}. Open your email app, tap the link to verify your address — you can sign in once it is confirmed.`
          : mode === 'reset'
            ? 'We will email you a secure link to choose a new password.'
            : 'If an account exists for that email, a reset link is on its way.';

  return (
    <div className="auth-screen">
      <section className="auth-card" aria-labelledby="auth-title">
        <span className="auth-mark">
          <LockKeyhole size={19} />
        </span>
        <div className="modal-eyebrow">YOUR QUIET CORNER</div>
        <h1 id="auth-title">{title}</h1>
        <p>{description}</p>

        {!isSupabaseConfigured && (
          <p className="auth-message" role="alert">
            Supabase is not configured — set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to
            enable accounts.
          </p>
        )}

        {mode === 'sent' || mode === 'confirm' ? (
          <>
            <p className="auth-message" role="status" style={{ color: '#73c991' }}>
              <MailCheck size={13} style={{ verticalAlign: '-2px', marginRight: 6 }} />
              {mode === 'sent'
                ? `Reset link sent to ${email.trim()}.`
                : `Confirmation link sent to ${email.trim()}.`}
            </p>
            {mode === 'confirm' && (
              <>
                <p className="auth-hint" style={{ textAlign: 'left', marginTop: 4 }}>
                  Open your email app and tap the confirmation link to verify your address. You can
                  sign in once it is confirmed.
                </p>
                {error && (
                  <p className="auth-message" role="alert">
                    {error}
                  </p>
                )}
                {notice && (
                  <p className="auth-message" role="status" style={{ color: '#73c991' }}>
                    {notice}
                  </p>
                )}
              </>
            )}
            {mode === 'confirm' ? (
              <button
                className="primary-button auth-submit"
                type="button"
                style={{ textDecoration: 'underline' }}
                onClick={() => switchMode('signin')}
              >
                Return to sign in
              </button>
            ) : (
              <button className="auth-switch" type="button" onClick={() => switchMode('signin')}>
                Return to sign in
              </button>
            )}
            {mode === 'confirm' && (
              <button
                className="auth-switch"
                type="button"
                disabled={resending || !isSupabaseConfigured}
                style={{
                  marginTop: 10,
                  opacity: resending || !isSupabaseConfigured ? 0.55 : undefined,
                }}
                onClick={() => void resend()}
              >
                {resending && <Loader2 size={12} className="animate-spin" />}
                Resend confirmation email
              </button>
            )}
          </>
        ) : (
          <form onSubmit={submit}>
            {mode === 'signup' && (
              <>
                <label className="field-label" htmlFor="auth-name">
                  DISPLAY NAME
                </label>
                <input
                  id="auth-name"
                  className="field"
                  type="text"
                  autoComplete="name"
                  maxLength={200}
                  placeholder="What should we call you?"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </>
            )}
            <label className="field-label" htmlFor="auth-email">
              EMAIL
            </label>
            <input
              id="auth-email"
              className="field"
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            {mode !== 'reset' && (
              <>
                <label className="field-label" htmlFor="auth-password">
                  PASSWORD
                </label>
                <div className="auth-field-wrap">
                  <input
                    id="auth-password"
                    className="field"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    required
                    minLength={6}
                    maxLength={1024}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    className="auth-field-toggle"
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                {mode === 'signup' && (
                  <small className="auth-hint">Use at least 6 characters.</small>
                )}
                {mode === 'signin' && (
                  <button
                    className="auth-switch"
                    type="button"
                    style={{ marginTop: 2 }}
                    onClick={() => switchMode('reset')}
                  >
                    Forgot password?
                  </button>
                )}
              </>
            )}
            {error && (
              <p className="auth-message" role="alert">
                {error}
              </p>
            )}
            {notice && (
              <p className="auth-message" role="status" style={{ color: '#73c991' }}>
                {notice}
              </p>
            )}
            <button
              className="primary-button auth-submit"
              type="submit"
              disabled={busy || !isSupabaseConfigured}
            >
              {busy && <Loader2 size={14} className="animate-spin" />}
              {mode === 'reset'
                ? 'Send reset link'
                : mode === 'signup'
                  ? 'Create account'
                  : 'Sign in'}
            </button>
          </form>
        )}

        {mode !== 'sent' && mode !== 'confirm' && (
          <button
            className="auth-switch"
            type="button"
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
        )}
        <small className="auth-hint" style={{ marginTop: 14, textAlign: 'center' }}>
          Your data can't be backed up until you sign in.
        </small>
      </section>
    </div>
  );
}
