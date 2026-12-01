import { useCallback, useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from './reducedMotion';

/**
 * Lightweight FLIP (First-Last-Invert-Play) hook for smooth `transform`-only list reflow
 * when rows are removed or inserted without animating height.
 */
export function useFlip(containerRef: React.RefObject<HTMLElement | null>, depsKey: string) {
  const prevTopsRef = useRef<Map<string, number>>(new Map());
  const armedRef = useRef(false);

  const capturePositions = useCallback(() => {
    const container = containerRef.current;
    if (!container || prefersReducedMotion()) return;
    const map = new Map<string, number>();
    const items = container.querySelectorAll<HTMLElement>('[data-flip-id]');
    for (const el of items) {
      const id = el.dataset.flipId;
      if (id) map.set(id, el.getBoundingClientRect().top);
    }
    prevTopsRef.current = map;
    armedRef.current = true;
  }, [containerRef]);

  useLayoutEffect(() => {
    if (!armedRef.current) return;
    armedRef.current = false;

    const container = containerRef.current;
    const prevTops = prevTopsRef.current;
    if (!container || prevTops.size === 0 || prefersReducedMotion()) return;

    const items = container.querySelectorAll<HTMLElement>('[data-flip-id]');
    const animated: HTMLElement[] = [];

    for (const el of items) {
      const id = el.dataset.flipId;
      if (!id) continue;
      const oldTop = prevTops.get(id);
      if (oldTop === undefined) continue;
      const newTop = el.getBoundingClientRect().top;
      const deltaY = oldTop - newTop;
      if (Math.abs(deltaY) < 1) continue;

      el.style.transition = 'none';
      el.style.transform = `translateY(${deltaY}px)`;
      animated.push(el);
    }

    if (animated.length === 0) return;

    // Force single layout flush, then play back to 0 using transform only
    void container.offsetHeight;
    for (const el of animated) {
      el.style.transition = 'transform var(--dur-base) var(--ease-out)';
      el.style.transform = '';
    }

    const cleanup = window.setTimeout(() => {
      for (const el of animated) {
        el.style.transition = '';
      }
    }, 240);

    return () => window.clearTimeout(cleanup);
  }, [containerRef, depsKey]);

  return { capturePositions };
}
