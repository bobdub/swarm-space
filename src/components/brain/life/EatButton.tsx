/**
 * EatButton — the "Eat" action on a Gathered tile. Cooked meals fill
 * Hunger; while a ghost, anything harvested (fruit, honey, fish, eggs or a
 * meal) is reborn food. Only shown where eating would do something.
 */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { isGhostFood, isMeal, LIFE_MAX, MEAL_HUNGER } from '@/lib/brain/life/lifeMetrics';
import { eatFromBag, subscribeLife } from '@/lib/brain/life/lifeStore';

/** Ghost flag and "belly full", the only life facts the button needs. */
function useLifeFlags(): { ghost: boolean; full: boolean } {
  const [ghost, setGhost] = useState(false);
  const [full, setFull] = useState(true);
  useEffect(() => subscribeLife((s) => {
    setGhost(s.ghost);
    setFull(s.hunger >= LIFE_MAX - 0.5);
  }), []);
  return { ghost, full };
}

export function EatButton({ foodId, label, held }: { foodId: string; label: string; held: number }) {
  const { ghost, full } = useLifeFlags();
  if (held < 1) return null;
  const meal = isMeal(foodId);
  if (!(ghost ? isGhostFood(foodId) : meal)) return null;
  const onEat = () => {
    const res = eatFromBag(foodId);
    if (res === 'fed') {
      toast.success(`You ate ${label}`, { id: 'life-eat', description: `+${MEAL_HUNGER[foodId as keyof typeof MEAL_HUNGER]} Hunger.` });
    } else if (res === 'full') {
      toast.message('You are full', { id: 'life-eat', description: 'Save it for later, or for a long row.' });
    }
    // 'reborn' has its own toast from the scene.
  };
  return (
    <button
      type="button"
      onClick={onEat}
      disabled={!ghost && full}
      data-testid={`eat-${foodId}`}
      className="mt-0.5 rounded-md border border-amber-400/50 bg-amber-400/10 px-2 py-0.5 text-[11px] font-medium text-amber-200 hover:bg-amber-400/20 disabled:opacity-40"
      title={ghost ? 'Eat to be reborn' : full ? 'You are full' : `Restores ${MEAL_HUNGER[foodId as keyof typeof MEAL_HUNGER]} Hunger`}
    >
      {ghost ? 'Eat · reborn' : `Eat +${MEAL_HUNGER[foodId as keyof typeof MEAL_HUNGER]}`}
    </button>
  );
}

export default EatButton;
