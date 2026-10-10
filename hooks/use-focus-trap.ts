import { useEffect, useRef } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), audio[controls], video[controls], [tabindex]:not([tabindex="-1"])';

// Open traps, innermost last: only the top one handles Tab, so a dialog opened over another keeps focus.
const stack: HTMLElement[] = [];

/** True when `node` is the innermost open trap — so Escape closes only the modal on top. */
export function isTopmostTrap(node: HTMLElement | null): boolean {
  return node !== null && stack[stack.length - 1] === node;
}

function focusablesIn(node: HTMLElement): HTMLElement[] {
  const all = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE));
  // Skip hidden controls (e.g. file inputs) — only where layout exists; jsdom has none.
  if (node.getClientRects().length === 0) return all;
  return all.filter((el) => el.getClientRects().length > 0);
}

/**
 * Keeps keyboard focus inside a modal while it's mounted: focus moves in on
 * open, Tab / Shift+Tab wrap around, and focus goes back to whatever had it
 * (the button that opened the modal) on close. Give the element tabIndex={-1}
 * so it can take focus itself when it has nothing focusable yet.
 * `focusContainer` focuses the modal itself rather than its first control
 * (an incoming call shouldn't put a stray Enter onto "Decline").
 */
export function useFocusTrap<T extends HTMLElement>({ focusContainer = false }: { focusContainer?: boolean } = {}) {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    stack.push(node);
    if (!node.contains(document.activeElement)) ((focusContainer ? null : focusablesIn(node)[0]) ?? node).focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || stack[stack.length - 1] !== node) return;
      const items = focusablesIn(node);
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      if (!first || !last) {
        e.preventDefault();
        node.focus();
      } else if (e.shiftKey && (current === first || current === node || !node.contains(current))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (current === last || !node.contains(current))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);

    return () => {
      document.removeEventListener("keydown", onKey);
      stack.splice(stack.indexOf(node), 1);
      if (opener?.isConnected) opener.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per open modal
  }, []);

  return ref;
}
