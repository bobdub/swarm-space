import { useEffect, useRef, useState } from 'react';
import { buildAvPeople, type AvPerson, type CallState } from './avPeople';

const RECHECK_MS = 1500;

function samePeople(a: AvPerson[], b: AvPerson[]): boolean {
  return a.length === b.length && a.every((x, i) => (Object.keys(x) as (keyof AvPerson)[]).every((k) => x[k] === b[i][k]));
}

/**
 * The people in a call, for `AvStage`. A picture can start or stop on a
 * track the caller already holds, which changes no state of theirs, so the
 * tracks are also looked at on a timer. The array only changes when somebody
 * in it did.
 */
export function useAvPeople(call: CallState): AvPerson[] {
  const [, recheck] = useState(0);
  const latest = useRef(call);
  latest.current = call;
  const held = useRef<AvPerson[]>([]);
  const next = buildAvPeople(call);
  if (!samePeople(held.current, next)) held.current = next;
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!samePeople(held.current, buildAvPeople(latest.current))) recheck((n) => n + 1);
    }, RECHECK_MS);
    return () => window.clearInterval(timer);
  }, []);
  return held.current;
}
