import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/*
 * Dialogs are rendered into <body>, outside the page, so an animated
 * (transformed) page can never turn their `position: fixed` into
 * page-relative positioning. While mounted, the page behind is scroll-locked.
 */

let lockCount = 0;
let savedScrollY = 0;

function lockBodyScroll(): void {
  lockCount += 1;
  if (lockCount > 1) return;
  savedScrollY = window.scrollY;
  const { style } = document.body;
  // position:fixed is the only lock iOS Safari respects; keep the page visually in place
  style.position = 'fixed';
  style.top = `-${savedScrollY}px`;
  style.left = '0';
  style.right = '0';
  style.width = '100%';
  style.overflow = 'hidden';
}

function unlockBodyScroll(): void {
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount > 0) return;
  const { style } = document.body;
  style.position = '';
  style.top = '';
  style.left = '';
  style.right = '';
  style.width = '';
  style.overflow = '';
  window.scrollTo(0, savedScrollY);
}

/** Locks page scroll while `active` is true. Nested locks are reference-counted. */
export function useBodyScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    lockBodyScroll();
    return unlockBodyScroll;
  }, [active]);
}

interface PortalProps {
  children: ReactNode;
  /** Lock page scroll while mounted (default true). */
  lockScroll?: boolean;
}

export function Portal({ children, lockScroll = true }: PortalProps) {
  useBodyScrollLock(lockScroll);
  return createPortal(children, document.body);
}
