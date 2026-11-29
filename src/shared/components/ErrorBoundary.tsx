import { Component, type ReactNode } from 'react';

// Top-level crash guard: a render error anywhere in the tree shows a styled
// fallback instead of a blank page. Class component — React requires it for
// error boundaries.
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string }) {
    console.error('Unhandled render error:', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="grid min-h-screen place-items-center bg-[var(--bg)] p-6 text-[var(--text)]">
        <div className="w-full max-w-md rounded-xl border border-[var(--line)] bg-[var(--surface)] p-6 text-center">
          <h1 className="text-lg font-semibold">Something went wrong</h1>
          <p className="mt-2 text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
            Keeper hit an unexpected error. Your data is stored locally and safely — reloading
            usually fixes this.
          </p>
          {import.meta.env.DEV && (
            <pre className="mt-3 max-h-32 overflow-auto rounded-lg bg-black/30 p-3 text-left text-[calc(11px_*_var(--font-scale,_1))] text-[var(--danger)]">
              {error.message}
            </pre>
          )}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 rounded-lg bg-[var(--accent)] px-4 py-2 text-[calc(13px_*_var(--font-scale,_1))] font-medium text-black transition-opacity hover:opacity-90"
          >
            Reload app
          </button>
        </div>
      </div>
    );
  }
}
