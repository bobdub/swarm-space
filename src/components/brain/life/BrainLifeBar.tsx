/**
 * BrainLifeBar — the Brain Bar: Health (ruby), Hunger (amber) and swimming
 * Stamina (azure) as three thin stacked meters in the top HUD, beside the
 * Brain status readout. Stamina only lights up and pulses while swimming
 * or recovering; a ghost sees one spectral line instead.
 */
import { useEffect, useState } from 'react';
import { LIFE_MAX, type LifeState } from '@/lib/brain/life/lifeMetrics';
import { isColdNow, isSwimmingNow, subscribeLife } from '@/lib/brain/life/lifeStore';
import { LIFE_COLORS } from './lifeFormat';

function Meter({ label, value, color, dim = false, pulse = false }: { label: string; value: number; color: string; dim?: boolean; pulse?: boolean }) {
  const pct = Math.max(0, Math.min(100, (value / LIFE_MAX) * 100));
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={LIFE_MAX}
      aria-valuenow={Math.round(value)}
      title={`${label} ${Math.round(value)} / ${LIFE_MAX}`}
      className={`relative h-[5px] w-full overflow-hidden rounded-full bg-white/10 ${dim ? 'opacity-40' : ''}`}
    >
      <div
        className={`absolute inset-y-0 left-0 rounded-full transition-[width] duration-500 ${pulse ? 'animate-pulse' : ''}`}
        style={{ width: `${pct}%`, backgroundColor: color, boxShadow: `0 0 6px ${color}` }}
      />
    </div>
  );
}

export function BrainLifeBar() {
  const [life, setLife] = useState<LifeState | null>(null);
  useEffect(() => subscribeLife(setLife), []);
  if (!life) return null;
  if (life.ghost) {
    return (
      <div className="w-full" data-testid="brain-life-bar" data-ghost="true">
        <div className="h-[5px] w-full animate-pulse rounded-full bg-gradient-to-r from-cyan-400/70 via-violet-400/70 to-cyan-400/70" />
        <div className="mt-0.5 text-right text-[9px] text-cyan-200/90">Ghost · free meal at the village bar</div>
      </div>
    );
  }
  const swimming = isSwimmingNow();
  const staminaActive = swimming || life.stamina < LIFE_MAX;
  return (
    <div className="flex w-full flex-col gap-[2px]" data-testid="brain-life-bar">
      <Meter label="Health" value={life.health} color={LIFE_COLORS.health} pulse={isColdNow() || life.health < LIFE_MAX * 0.2} />
      <Meter label="Hunger" value={life.hunger} color={LIFE_COLORS.hunger} pulse={life.hunger === 0} />
      <Meter label="Stamina" value={life.stamina} color={LIFE_COLORS.stamina} dim={!staminaActive} pulse={swimming} />
    </div>
  );
}

export default BrainLifeBar;
