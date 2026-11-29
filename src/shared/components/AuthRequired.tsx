import type { ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { requestSignIn } from '../utilities/authPrompt';

// Standard "sign in required" gate for account-only features: a flat bar —
// icon + title/description on the left, Sign in button on the right — styled
// like the app's other glass panels. Opens the auth modal via requestSignIn().
export function AuthRequired({
  message,
  title = 'Sign in required',
  className = 'mx-auto max-w-2xl p-4',
}: {
  message: ReactNode;
  title?: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <div className="panel flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
        <div
          className="grid h-9 w-9 shrink-0 place-items-center rounded-lg"
          style={{
            background: 'color-mix(in srgb, var(--accent) 16%, transparent)',
            color: 'var(--accent)',
          }}
        >
          <Lock size={16} />
        </div>
        <div className="min-w-0 flex-1 basis-40">
          <div className="text-[calc(13px_*_var(--font-scale,_1))] font-semibold">{title}</div>
          <p className="text-[calc(11.5px_*_var(--font-scale,_1))] leading-snug text-[var(--muted)]">
            {message}
          </p>
        </div>
        <button type="button" className="btn primary !min-h-8 shrink-0" onClick={requestSignIn}>
          Sign in
        </button>
      </div>
    </div>
  );
}
