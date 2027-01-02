/** The pub's own paper: what the quiz sheet is written on, and the ink and wax on it. */
import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const INK = '#33200f';
export const WAX = '#8e1f1a';

/** A torn edge all the way round, in fixed steps so it never shimmers. */
const TORN = (() => {
  const nick = (i: number) => 3 + 3 * Math.abs(Math.sin(i * 12.9898) * 43758.5453 % 1);
  const steps = 40;
  const at = (i: number) => `${(i / steps) * 100}%`;
  const run = Array.from({ length: steps - 1 }, (_, i) => i + 1);
  return `polygon(${[
    ...run.map((i) => `${at(i)} ${nick(i).toFixed(1)}px`),
    ...run.map((i) => `calc(100% - ${nick(i + 50).toFixed(1)}px) ${at(i)}`),
    ...run.map((i) => `${at(steps - i)} calc(100% - ${nick(i + 100).toFixed(1)}px)`),
    ...run.map((i) => `${nick(i + 150).toFixed(1)}px ${at(steps - i)}`),
  ].join(',')})`;
})();

/** Old paper, darker at the edges, with the ring a tankard left on it. */
export const PAPER: CSSProperties = {
  color: INK,
  clipPath: TORN,
  fontFamily: '"Palatino Linotype", Palatino, "Book Antiqua", Georgia, "Times New Roman", serif',
  background: [
    'radial-gradient(circle at 88% 82%, transparent 46px, rgba(120,70,20,.20) 48px, rgba(120,70,20,.10) 53px, transparent 55px)',
    'radial-gradient(ellipse at 12% 24%, rgba(140,90,30,.14), transparent 26%)',
    'radial-gradient(ellipse at center, transparent 55%, rgba(120,72,20,.38))',
    'repeating-linear-gradient(3deg, rgba(120,80,30,.035) 0 2px, transparent 2px 5px)',
    'linear-gradient(160deg, #f8ebc6, #f0dcab 55%, #e8cf98)',
  ].join(','),
};

export const FOCUS = 'outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#33200f]';

/** The printer's ornament between two parts of the sheet. */
export const Flourish = () => (
  <div aria-hidden className="my-3 flex items-center gap-2 opacity-60">
    <span className="h-px flex-1 bg-current" /><span className="text-sm leading-none">❦</span><span className="h-px flex-1 bg-current" />
  </div>
);

/** A button pressed in red wax. */
export function WaxButton({ className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  return (
    <button
      type="button"
      className={cn('min-h-12 rounded-[1.6rem_1.9rem_1.5rem_2rem] px-7 py-2.5 text-lg font-bold text-[#fff3da] transition-transform active:scale-[.98] disabled:opacity-50', FOCUS, className)}
      style={{
        background: 'radial-gradient(circle at 35% 28%, #c9443a, #9c231d 55%, #74140f)',
        boxShadow: 'inset 0 2px 3px rgba(255,210,180,.45), inset 0 -3px 5px rgba(50,0,0,.45), 0 2px 5px rgba(60,20,0,.4)',
      }}
      {...rest}
    >
      {children}
    </button>
  );
}

/** Something written in red at the foot, when a thing can't be done. */
export const Note = ({ children }: { children: ReactNode }) => <p role="alert" className="mt-3 text-center text-[15px] font-semibold" style={{ color: WAX }}>{children}</p>;
