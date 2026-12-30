/**
 * barOrders — ordering for yourself at the bar counter, or at a snack stand
 * upstairs, where nobody serves and so nobody is tipped.
 *
 * The SWARM goes into the Market Vault as a signed pool donation, exactly
 * like Support the Vault, but marked for the bar tab so it lands on the
 * patron's own drinking record and never on the Donor Leaderboard. When a
 * villager is serving, 2% of the price is their tip (`bartenderTip.ts`). Once paid,
 * the glass is poured: the floating pint and the chat line everyone sees.
 */

import { getCurrentUser } from '@/lib/auth';
import { isGuestUser } from '@/lib/preview/guestAccess';
import {
  barTabMeta,
  findDrink,
  MAX_DRINKS_PER_ORDER,
  orderCost,
  type BarDrink,
} from '@/lib/blockchain/infinity/barTab';
import { offlineSpendProblem } from '@/lib/world/playMode';
import { payTip, servingBartender, shareOrder } from './bartenderTip';
import { serveDrink, type DrinkEvent } from './drinks';

let ordering = false;

export const SNACK_STAND = 'at the snack stand';

/** Why `user` can't order right now (signed out, a guest, or offline), or null when they can. */
export function barOrderProblem(user: ReturnType<typeof getCurrentUser>, where = 'at the bar'): string | null {
  if (!user) return `Sign in to order ${where}.`;
  if (isGuestUser(user)) return 'Guests can look at the menu. Sign in as a member to order.';
  return offlineSpendProblem(`order ${where}`);
}

export async function orderAtBar(params: {
  drinkId: string;
  qty: number;
  /** Who to show the glass beside: the local avatar's body id(s). */
  bodyIds: string[];
  fromName: string;
  /** Ordered at a snack stand upstairs. */
  stand?: boolean;
}): Promise<{ drink: BarDrink; qty: number; cost: number; tip: { to: string; amount: number } | null }> {
  if (ordering) throw new Error('Your last order is still being served.');
  const drink = findDrink(params.drinkId);
  if (!drink) throw new Error("That's not on the menu.");
  const qty = Math.floor(params.qty);
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > MAX_DRINKS_PER_ORDER) {
    throw new Error(`Order between 1 and ${MAX_DRINKS_PER_ORDER} at a time.`);
  }
  const user = getCurrentUser();
  const problem = barOrderProblem(user, params.stand ? SNACK_STAND : undefined);
  if (problem || !user) throw new Error(problem ?? 'Sign in to order at the bar.');
  const cost = orderCost(drink, qty);
  const bartender = params.stand ? null : servingBartender();
  const { tip, vault } = shareOrder(cost, bartender);
  let tipped: { to: string; amount: number } | null = null;
  ordering = true;
  try {
    // Same vault, same signed record as a donation; the bar tab marker keeps it off the board.
    const { donateToRewardPool } = await import('@/lib/blockchain/creditWrapping');
    if (bartender) {
      // Both parts together have to be there before either is paid.
      const { swarmSpendProblem } = await import('@/lib/blockchain/token');
      const short = await swarmSpendProblem(user.id, cost, 'charged');
      if (short) throw new Error(short);
    }
    await donateToRewardPool(user.id, vault, barTabMeta(drink, qty));
    if (bartender && tip > 0) {
      try {
        await payTip(user.id, bartender, tip);
        tipped = { to: bartender, amount: tip };
      } catch (err) {
        // The drink is paid for. A lost tip is no reason to say otherwise.
        console.warn('[bar] the tip could not be paid', err);
      }
    }
  } finally {
    ordering = false;
  }
  const evt: DrinkEvent = {
    id: `bar-${user.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    fromPeerId: user.id,
    fromName: params.fromName,
    toPeerIds: [...new Set(params.bodyIds.filter(Boolean))],
    round: false,
    solo: true,
    drinkName: drink.name,
    itemId: drink.id,
    ...(params.stand ? { stand: true } : null),
    qty,
    ts: Date.now(),
  };
  serveDrink(evt);
  return { drink, qty, cost: tipped ? cost : vault, tip: tipped };
}
