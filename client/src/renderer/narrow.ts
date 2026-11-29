// GitHub#777: whether the window shows its narrow (phone) layout. The rule is `isNarrow` in
// src/shared/layout.ts; App measures the window once (`useWindowNarrow`) and hands the answer down
// through `NarrowContext`, so every part of the window switches at the same moment. Components ask
// `useNarrow()`; the stylesheet keys off the app root's `data-layout`, which App sets from the same answer.

import { createContext, useContext, useEffect, useState } from 'react';
import { isNarrow } from '../shared/layout';

export const NarrowContext = createContext(false);

export function useNarrow(): boolean {
  return useContext(NarrowContext);
}

/** the window's own width, read again whenever it changes */
export function useWindowNarrow(): boolean {
  const read = () => (typeof window === 'undefined' ? false : isNarrow(window.innerWidth));
  const [narrow, setNarrow] = useState(read);
  useEffect(() => {
    const on = () => setNarrow(read());
    on();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return narrow;
}
