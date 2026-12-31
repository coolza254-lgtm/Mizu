import { useMemo, useRef } from 'react';

/** Tracks whether a ScrollView is moving, without re-rendering. */
export function useScrolling() {
  const scrolling = useRef(false);
  const handlers = useMemo(() => {
    const on = () => {
      scrolling.current = true;
    };
    const off = () => {
      scrolling.current = false;
    };
    return { onScrollBeginDrag: on, onScrollEndDrag: off, onMomentumScrollBegin: on, onMomentumScrollEnd: off };
  }, []);
  return { scrolling, handlers };
}
