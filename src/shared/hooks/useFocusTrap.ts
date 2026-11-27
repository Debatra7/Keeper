import { useEffect, type RefObject } from 'react';

// Focus trap for modal dialogs (accessibility pass): moves focus into the
// container when it opens, cycles Tab/Shift+Tab within it, and restores
// focus to the previously focused element on close. Respects an existing
// autofocus target inside the dialog (e.g. ConfirmDialog's confirm button).
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const el = ref.current;
    if (!el) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const items = () =>
      Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (n) => n.getClientRects().length > 0
      );
    if (!el.contains(document.activeElement)) {
      (items()[0] ?? el).focus();
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const list = items();
      if (list.length === 0) {
        e.preventDefault();
        el.focus();
        return;
      }
      const head = list[0];
      const tail = list[list.length - 1];
      const current = document.activeElement;
      const outside = !(current instanceof Node) || !el.contains(current);
      if (e.shiftKey ? current === head || outside : current === tail || outside) {
        e.preventDefault();
        (e.shiftKey ? tail : head).focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      previous?.focus();
    };
  }, [ref, active]);
}
