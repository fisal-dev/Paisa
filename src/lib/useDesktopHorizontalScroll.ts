import { useEffect, useState } from 'react';

const DRAG_THRESHOLD_PX = 5;

/**
 * Lets a horizontal chip row scroll on desktop:
 * - mouse wheel (vertical) scrolls the row sideways when it overflows
 * - click-and-drag with the mouse scrolls it (a drag never triggers a chip click)
 * Touch and pen input are left to the browser's native swipe.
 *
 * Usage: const setRowEl = useDesktopHorizontalScroll(); <div ref={setRowEl} />
 */
export function useDesktopHorizontalScroll() {
  const [el, setEl] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!el) return;

    const canScroll = () => el.scrollWidth > el.clientWidth + 1;

    const onWheel = (event: WheelEvent) => {
      if (!canScroll() || event.ctrlKey) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const max = el.scrollWidth - el.clientWidth;
      const atStart = el.scrollLeft <= 0 && event.deltaY < 0;
      const atEnd = el.scrollLeft >= max - 1 && event.deltaY > 0;
      if (atStart || atEnd) return; // let the page/sheet scroll normally at the edges
      event.preventDefault();
      el.scrollLeft += event.deltaY;
    };

    let pointerId: number | null = null;
    let startX = 0;
    let startScroll = 0;
    let dragged = false;

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || event.button !== 0 || !canScroll()) return;
      pointerId = event.pointerId;
      startX = event.clientX;
      startScroll = el.scrollLeft;
      dragged = false;
    };

    const onPointerMove = (event: PointerEvent) => {
      if (pointerId !== event.pointerId) return;
      const dx = event.clientX - startX;
      if (!dragged && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
      if (!dragged) {
        dragged = true;
        el.setPointerCapture(event.pointerId);
        el.style.cursor = 'grabbing';
      }
      el.scrollLeft = startScroll - dx;
    };

    const endDrag = (event: PointerEvent) => {
      if (pointerId !== event.pointerId) return;
      pointerId = null;
      el.style.cursor = '';
      if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
    };

    // Swallow the click that ends a drag so a chip isn't selected by accident
    const onClickCapture = (event: MouseEvent) => {
      if (!dragged) return;
      dragged = false;
      event.preventDefault();
      event.stopPropagation();
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
    el.addEventListener('click', onClickCapture, true);

    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', endDrag);
      el.removeEventListener('pointercancel', endDrag);
      el.removeEventListener('click', onClickCapture, true);
    };
  }, [el]);

  return setEl;
}
