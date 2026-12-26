import { useEffect, type RefObject } from 'react';

/** A new screen is read from its top, on the page as in the window over the room. */
export function useFromTop(ref: RefObject<HTMLElement>): void {
  useEffect(() => { (ref.current?.closest('[data-scrolls]') ?? window).scrollTo(0, 0); }, [ref]);
}
