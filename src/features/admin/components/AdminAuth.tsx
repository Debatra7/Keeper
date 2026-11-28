import { useState, type FormEvent } from 'react';
import { ArrowLeft, LockKeyhole, ShieldAlert } from 'lucide-react';
import { verifyAdminKey } from '../service';

export function AdminAuth({ onSuccess, onExit }: { onSuccess: () => void; onExit: () => void }) {
  const [keyInput, setKeyInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await verifyAdminKey(keyInput.trim());
    if (result.ok) onSuccess();
    else setError(result.error);
    setBusy(false);
  };

  return (
    <div className="grid min-h-screen place-items-center bg-[var(--bg)] p-4 text-[var(--text)]">
      <button type="button" className="btn ghost absolute left-6 top-6" onClick={onExit}>
        <ArrowLeft size={15} /> Back to Keeper
      </button>
      <form onSubmit={handleSubmit} className="panel w-full max-w-md p-6">
        <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full border border-[var(--accent)]/30 bg-[var(--accent)]/10 text-[var(--accent)]">
          <LockKeyhole size={22} />
        </div>
        <h1 className="text-center text-xl font-bold">Developer Dashboard</h1>
        <p className="mt-1 text-center text-[calc(12.5px_*_var(--font-scale,_1))] text-[var(--muted)]">
          Enter the admin key to manage site-wide defaults.
        </p>
        <label className="label-text mt-5">ADMIN KEY</label>
        <input
          className="input-field"
          type="password"
          autoComplete="off"
          autoFocus
          placeholder="Admin passphrase"
          value={keyInput}
          onChange={(e) => setKeyInput(e.target.value)}
        />
        {error && (
          <p className="mt-2 flex items-center gap-1.5 text-[calc(12px_*_var(--font-scale,_1))] text-[var(--danger)]">
            <ShieldAlert size={13} /> {error}
          </p>
        )}
        <button type="submit" className="btn primary mt-4 w-full justify-center" disabled={busy}>
          {busy ? 'Verifying…' : 'Unlock dashboard'}
        </button>
      </form>
    </div>
  );
}
