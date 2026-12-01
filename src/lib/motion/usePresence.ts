import { useEffect, useState } from 'react';
import { prefersReducedMotion } from './reducedMotion';

export interface PresenceState {
  /** Whether the element should remain mounted in the DOM. */
  mounted: boolean;
  /** Whether the element is in its visible (`'open'`) or entering/exiting (`'closed'`) visual state. */
  visible: boolean;
  /** True while entering or exiting so `will-change` can be applied transiently. */
  animating: boolean;
}

/**
 * Keeps a sheet or dialog mounted until its exit transition completes (~70% of enter duration),
 * while remaining fully interruptible if reopened mid-exit.
 */
export function usePresence(open: boolean, exitMs = 196): PresenceState {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);
  const [animating, setAnimating] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setMounted(true);
      setAnimating(true);
    } else {
      setVisible(false);
      setAnimating(true);
    }
  }

  useEffect(() => {
    const reduced = prefersReducedMotion();

    if (open) {
      if (reduced) {
        const raf = window.requestAnimationFrame(() => {
          setVisible(true);
          setAnimating(false);
        });
        return () => window.cancelAnimationFrame(raf);
      }

      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setVisible(true);
        });
      });
      const done = window.setTimeout(() => setAnimating(false), Math.round(exitMs * 1.5));
      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2) window.cancelAnimationFrame(raf2);
        window.clearTimeout(done);
      };
    }

    if (!mounted) return;
    const delay = reduced ? 90 : exitMs;
    const timer = window.setTimeout(() => {
      setMounted(false);
      setAnimating(false);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [open, mounted, exitMs]);

  return { mounted, visible, animating };
}
