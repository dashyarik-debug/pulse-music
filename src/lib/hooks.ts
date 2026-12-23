'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';

/** True only after the component has mounted on the client (avoids SSR mismatch with persisted state). */
export function useMounted(): boolean {
  return useSyncExternalStore(subscribe, () => true, () => false);
}
function subscribe() { return () => {}; }

/** Debounce a changing value. */
export function useDebounced<T>(value: T, delay = 350): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}
