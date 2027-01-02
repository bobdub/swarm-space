import { Children, useEffect, useState, type ReactNode } from 'react';

/**
 * Brings its children into the scene one a frame, each in a turn of its own, so
 * that the page can answer in between. For what is only looked at: a floor or a
 * wall that somebody may already stand on must be there from the first frame.
 */
export function OneByOne({ children }: { children: ReactNode }): JSX.Element {
  const all = Children.toArray(children);
  const [shown, setShown] = useState(0);
  const more = shown < all.length;
  useEffect(() => {
    if (!more) return;
    const frame = requestAnimationFrame(() => setShown(shown + 1));
    return () => cancelAnimationFrame(frame);
  }, [more, shown]);
  return <>{all.slice(0, shown)}</>;
}
