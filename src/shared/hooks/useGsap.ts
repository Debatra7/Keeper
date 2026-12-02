import { useLayoutEffect, useRef, type DependencyList, type RefObject } from 'react';
import gsap from 'gsap';

// GSAP runs outside CSS, so the base-layer prefers-reduced-motion rules
// don't reach it — check the media query before starting any tween.
export function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

// Fades/slides the referenced element (or its `selector` descendants) in on
// mount and whenever `deps` change. Kills the tween on cleanup/re-run.
export function useGsapEnter<T extends HTMLElement = HTMLDivElement>(
  ref: RefObject<T | null>,
  deps: DependencyList,
  opts: { selector?: string; y?: number; duration?: number; delay?: number; stagger?: number } = {}
) {
  const { selector, y = 14, duration = 0.32, delay = 0, stagger = 0 } = opts;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion()) return;
    const targets = selector ? el.querySelectorAll(selector) : el;
    if ((targets as NodeListOf<Element>).length === 0) return;
    const tween = gsap.fromTo(
      targets,
      { autoAlpha: 0, y },
      {
        autoAlpha: 1,
        y: 0,
        duration,
        delay,
        stagger,
        ease: 'power3.out',
        clearProps: 'opacity,visibility,transform',
      }
    );
    return () => {
      tween.kill();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

// Fades an overlay in and pops its first child (the dialog) up smoothly.
// Returns a ref to attach to the overlay element.
export function useGsapOverlay<T extends HTMLElement = HTMLDivElement>(active = true) {
  const ref = useRef<T | null>(null);
  useLayoutEffect(() => {
    if (!active || prefersReducedMotion()) return;
    const root = ref.current;
    if (!root) return;
    const panel = root.firstElementChild as HTMLElement | null;
    // NOTE: animate `opacity`, not `autoAlpha` — autoAlpha applies
    // `visibility: hidden` while fading in, which silently swallows focus()
    // calls (e.g. modal autoFocus / focus traps landing on <body>).
    const overlayTween = gsap.fromTo(
      root,
      { opacity: 0 },
      { opacity: 1, duration: 0.18, ease: 'power1.out' }
    );
    const panelTween = panel
      ? gsap.fromTo(
          panel,
          { opacity: 0, y: 16, scale: 0.97 },
          {
            opacity: 1,
            y: 0,
            scale: 1,
            duration: 0.3,
            delay: 0.02,
            ease: 'power3.out',
            clearProps: 'opacity,visibility,transform',
          }
        )
      : null;
    return () => {
      overlayTween.kill();
      panelTween?.kill();
    };
  }, [active]);
  return ref;
}
