/**
 * EatButton — the "Eat" action on a Gathered tile. Raw food and cooked meals
 * fill Hunger and Health; while a ghost, any of them is reborn food.
 */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { FOOD_POINTS, isEdible, isSated } from '@/lib/brain/life/lifeMetrics';
import { eatFromBag, subscribeLife } from '@/lib/brain/life/lifeStore';

/** Ghost flag and "nothing to gain", the only life facts the button needs. */
function useLifeFlags(): { ghost: boolean; full: boolean } {
  const [ghost, setGhost] = useState(false);
  const [full, setFull] = useState(true);
  useEffect(() => subscribeLife((s) => {
    setGhost(s.ghost);
    setFull(isSated(s));
  }), []);
  return { ghost, full };
}

export function EatButton({ foodId, label, held }: { foodId: string; label: string; held: number }) {
  const { ghost, full } = useLifeFlags();
  if (held < 1) return null;
  if (!isEdible(foodId)) return null;
  const points = FOOD_POINTS[foodId];
  const onEat = () => {
    const res = eatFromBag(foodId);
    if (res === 'fed') {
      toast.success(`You ate ${label}`, { id: 'life-eat', description: `+${points} Hunger and Health.` });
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
      title={ghost ? 'Eat to be reborn' : full ? 'You are full' : `Restores ${points} Hunger and Health`}
    >
      {ghost ? 'Eat · reborn' : `Eat +${points}`}
    </button>
  );
}

export default EatButton;
