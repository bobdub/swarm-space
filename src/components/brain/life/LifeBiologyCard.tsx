/**
 * LifeBiologyCard — the "Life & Biology" inspector: exact Health, Hunger
 * and Stamina, time until starving, distance swum and the endurance it has
 * earned. Shown in Settings and in the Builder's Options tab.
 */
import { useEffect, useState } from 'react';
import {
  enduranceFor,
  ENDURANCE_TIERS,
  HUNGER_SECONDS,
  GHOST_WAY_BACK,
  LIFE_MAX,
  MEAL_HUNGER,
  RAW_FOOD_POINTS,
  secondsUntilStarving,
  swimMetresLeft,
  type LifeState,
} from '@/lib/brain/life/lifeMetrics';
import { bindLifeUser, subscribeLife } from '@/lib/brain/life/lifeStore';
import { COOKABLE_FOODS } from '@/lib/world/cooking';
import { formatDuration, LIFE_COLORS } from './lifeFormat';

function formatKm(m: number): string {
  return `${(m / 1000).toFixed(m < 10_000 ? 2 : 1)} km`;
}

function Row({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="flex items-center gap-2 text-foreground/70">
        {color && <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />}
        {label}
      </span>
      <span className="font-mono tabular-nums">{value}</span>
    </div>
  );
}

export function LifeBiologyCard({ userId, compact = false }: { userId?: string | null; compact?: boolean }) {
  const [life, setLife] = useState<LifeState | null>(null);
  useEffect(() => {
    if (userId) bindLifeUser(userId);
    return subscribeLife(setLife);
  }, [userId]);
  if (!life) return null;
  const endurance = enduranceFor(life.swumM);
  const pts = (v: number) => `${Math.round(v)} / ${LIFE_MAX}`;
  return (
    <div className="space-y-3" data-testid="life-biology-card">
      <div>
        <h2 className={compact ? 'text-sm font-semibold' : 'text-xl font-bold'}>Life &amp; Biology</h2>
        {!compact && (
          <p className="text-sm text-foreground/60">
            Your body in the Brain. Time only counts while you are in the Brain; nothing here is shared with anyone.
          </p>
        )}
      </div>
      {life.ghost ? (
        <div className="rounded-xl border border-cyan-400/30 bg-cyan-400/10 p-3 text-sm text-cyan-100">
          You are a ghost. Wander as long as you like: tools and building are put away. {GHOST_WAY_BACK}
        </div>
      ) : (
        <div className="space-y-1.5">
          <Row label="Health" value={pts(life.health)} color={LIFE_COLORS.health} />
          <Row label="Hunger" value={pts(life.hunger)} color={LIFE_COLORS.hunger} />
          <Row label="Stamina" value={pts(life.stamina)} color={LIFE_COLORS.stamina} />
          <Row
            label={life.hunger > 0 ? 'Starving in' : 'Starving: losing Health'}
            value={life.hunger > 0 ? formatDuration(secondsUntilStarving(life)) : '−0.5 / s'}
          />
          <Row label="Swim left on this Stamina" value={formatKm(swimMetresLeft(life))} />
        </div>
      )}
      <div className="space-y-1.5 border-t border-border/40 pt-2">
        <Row label="Total swum" value={formatKm(life.swumM)} />
        <Row label="Endurance" value={`${endurance.label} · ${endurance.rangeM / 1000} km range`} />
        <Row
          label="Next endurance"
          value={endurance.nextKm === null ? 'Top tier' : `at ${endurance.nextKm} km swum (${ENDURANCE_TIERS[endurance.tier + 1].rangeM / 1000} km range)`}
        />
        <Row label="Times fallen" value={String(life.deaths)} />
      </div>
      {!compact && (
        <p className="text-xs text-foreground/50">
          A full belly lasts {formatDuration(HUNGER_SECONDS)} in the Brain (three in-game days). Eating fills it, and heals Health by as much:{' '}
          🍎 Fruit +{RAW_FOOD_POINTS.food}, 🍯 Honey +{RAW_FOOD_POINTS.honey}, 🥚 raw Egg +{RAW_FOOD_POINTS.egg}, 🐟 raw Fish +{RAW_FOOD_POINTS.fish},{' '}
          {COOKABLE_FOODS.map((f) => `${f.cookedIcon} ${f.label} +${MEAL_HUNGER[f.cooked]}`).join(', ')}. Stamina only drains
          while swimming in deep water and refills out of it.
        </p>
      )}
    </div>
  );
}

export default LifeBiologyCard;
