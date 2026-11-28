import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { vi } from 'vitest';
import gsap from 'gsap';

// Unmount React trees between tests (RTL auto-cleanup requires globals).
afterEach(() => cleanup());

// ---- gsap -----------------------------------------------------------------
// GSAP tweens need real layout/paint; in jsdom they add nothing. Replace the
// tween factories with inert stubs so components mount instantly.
const tween = {
  kill: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  revert: vi.fn(),
  progress: vi.fn(() => tween),
  timeScale: vi.fn(() => tween),
};
// Fire onComplete asynchronously like a finished tween — components rely on
// it for exit animations (e.g. toast dismissal).
const finishVars = (vars: unknown) => {
  const v = vars as { onComplete?: () => void } | undefined;
  if (v && typeof v.onComplete === 'function') {
    setTimeout(() => v.onComplete!(), 0);
  }
  return tween;
};
// @ts-expect-error test stub
gsap.fromTo = vi.fn((...args: unknown[]) => finishVars(args.at(-1)));
// @ts-expect-error test stub
gsap.to = vi.fn((...args: unknown[]) => finishVars(args.at(-1)));
// @ts-expect-error test stub
gsap.from = vi.fn((...args: unknown[]) => finishVars(args.at(-1)));
gsap.set = vi.fn();

// ---- browser APIs jsdom lacks ----------------------------------------------
if (typeof URL.createObjectURL === 'undefined') {
  URL.createObjectURL = vi.fn(() => 'blob:mock-url');
  URL.revokeObjectURL = vi.fn();
}
if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = vi.fn();
}
