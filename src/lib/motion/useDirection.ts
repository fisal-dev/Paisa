import { useState } from 'react';

export type MotionDirection = 'forward' | 'backward' | 'none';

/**
 * Tracks directional movement between ordered indices/keys (tabs, months, years, segments).
 * Returns `'none'` on first mount so initial paint never animates.
 */
export function useDirection<T extends number | string>(
  current: T
): { direction: MotionDirection; changeKey: number } {
  const [state, setState] = useState<{
    prev: T;
    direction: MotionDirection;
    changeKey: number;
  }>({
    prev: current,
    direction: 'none',
    changeKey: 0,
  });

  if (current !== state.prev) {
    const dir: MotionDirection = current > state.prev ? 'forward' : 'backward';
    setState({
      prev: current,
      direction: dir,
      changeKey: state.changeKey + 1,
    });
  }

  return { direction: state.direction, changeKey: state.changeKey };
}
