/**
 * Coins for the house's machines. One coin is one game. They are bought with
 * Credits or SWARM, and what is paid goes into the Market Vault. Members' own
 * games keep the price their author set and take no coins.
 */
import { getCurrentUser } from '@/lib/auth';
import { payVault, vaultPrice, type VaultCurrency, type VaultPrice } from '@/lib/blockchain/vaultSale';
import { isGuestUser } from '@/lib/preview/guestAccess';
import { offlineSpendProblem } from '@/lib/world/playMode';
import { changeCoins } from './arcadeStore';

/** What one coin costs, in SWARM. In Credits it is the same value at the Market's rate. */
export const COIN_SWARM = 0.1;
/** How many can be bought at once. More at a time means fewer payments on everybody's ledger. */
export const COIN_PACKS = [1, 5, 10] as const;

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
export const coinsPrice = (count: number): Promise<VaultPrice> => vaultPrice(round6(count * COIN_SWARM));
export const coinWord = (count: number): string => `${count.toLocaleString()} ${count === 1 ? 'coin' : 'coins'}`;

/** Buy coins for the signed-in member, at the price they were shown. Throws, and charges nothing, when it can't be done. */
export async function buyCoins(count: number, currency: VaultCurrency, price: VaultPrice): Promise<void> {
  const buy = async () => {
    const user = getCurrentUser();
    if (!user || isGuestUser(user)) throw new Error('Sign in with an account to buy coins.');
    if (!(COIN_PACKS as readonly number[]).includes(count)) throw new Error('Coins are not sold in that number.');
    const offline = offlineSpendProblem('buy coins');
    if (offline) throw new Error(offline);
    if (currency === 'SWARM') {
      const { swarmSpendProblem } = await import('@/lib/blockchain/token');
      const short = await swarmSpendProblem(user.id, price.swarm, 'spent');
      if (short) throw new Error(short);
    }
    await payVault(user.id, price, currency, `Arcade: ${coinWord(count)}`, { arcadeCoins: count });
    await changeCoins(user.id, count);
  };
  await (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('swarm-arcade-buy', buy) : buy());
}

/** Put one coin in a machine. Null when there is none, else how to give it back when no game came of it. */
export async function insertCoin(): Promise<(() => Promise<unknown>) | null> {
  const me = getCurrentUser()?.id;
  return me && await changeCoins(me, -1) ? () => changeCoins(me, 1) : null;
}
