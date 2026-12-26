import { Gamepad2 } from 'lucide-react';

/** The picture on a game's cabinet, or a stand-in. */
export function Cover({ cover, className = '' }: { cover?: string; className?: string }) {
  return (
    <span className={`flex aspect-[4/3] items-center justify-center overflow-hidden bg-gradient-to-br from-primary/40 to-secondary ${className}`}>
      {cover ? <img src={cover} alt="" className="h-full w-full object-cover" /> : <Gamepad2 className="h-10 w-10 text-foreground/70" aria-hidden />}
    </span>
  );
}
