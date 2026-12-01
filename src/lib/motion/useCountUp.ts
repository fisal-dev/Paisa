import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './reducedMotion';

/**
 * Smoothly counts a numeric value from its previous value to `target` over `durationMs`
 * using `requestAnimationFrame` with cubic ease-out.
 * Never animates on first mount (starts immediately at `target`), and skips animation
 * when `prefers-reduced-motion: reduce` is active.
 */
export function useCountUp(target: number, durationMs = 300): number {
  const [display, setDisplay] = useState(target);
  const currentRef = useRef(target);
  const isFirstRenderRef = useRef(true);

  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      currentRef.current = target;
      return;
    }

    const from = currentRef.current;
    if (from === target || prefersReducedMotion() || durationMs <= 0) {
      currentRef.current = target;
      const raf = window.requestAnimationFrame(() => setDisplay(target));
      return () => window.cancelAnimationFrame(raf);
    }

    let rafId = 0;
    const start = performance.now();

    const step = (now: number) => {
      const elapsed = now - start;
      const t = Math.min(1, elapsed / durationMs);
      // Cubic ease-out
      const eased = 1 - (1 - t) ** 3;
      const next = Math.round(from + (target - from) * eased);
      currentRef.current = next;
      setDisplay(next);
      if (t < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        currentRef.current = target;
        setDisplay(target);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [target, durationMs]);

  return display;
}
