import { Cat, Crown, Shield, Skull, Sword, Terminal, Wand2, type LucideIcon } from 'lucide-react';
import { DM_STYLE, STYLES, type StyleId } from '@/lib/roleplay/character';
import { cn } from '@/lib/utils';

const ICONS: Record<StyleId, LucideIcon> = {
  ninja: Sword, pirate: Skull, wizard: Wand2, knight: Shield, hacker: Terminal, cat: Cat, dragonmaster: Crown,
};

export function StyleBadge({ style, className }: { style: StyleId; className?: string }) {
  const Icon = ICONS[style];
  const { color, label } = STYLES[style];
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-full border-2', style === DM_STYLE && 'ring-2 ring-gold/50 ring-offset-2 ring-offset-card', className)}
      style={{ borderColor: color, color, backgroundColor: `${color}22` }}
    >
      <Icon className="h-1/2 w-1/2" aria-hidden />
    </span>
  );
}
