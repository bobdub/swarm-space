/**
 * Who has a copy of a game coming.
 *
 * A sale for SWARM is an ordinary signed transfer from the buyer to the author
 * that names the game (`meta.gameSale`). All of it goes to the author. The
 * author's device gives the copy out once its own ledger holds that payment,
 * and a buyer can always ask again: the payment stays the proof.
 *
 * A sale for money happens in the author's own shop. SWARM can't see it, so
 * the author hands the buyer a copy code, which works once.
 */
import { getCurrentUser } from '@/lib/auth';
import { getSwarmChain } from '@/lib/blockchain/chain';
import { NATIVE_ASSET_ID } from '@/lib/blockchain/network';
import type { SwarmBlock, SwarmTransaction } from '@/lib/blockchain/types';
import { verifyWalletTip } from '@/lib/blockchain/wallets/tipSignature';
import { isGuestUser } from '@/lib/preview/guestAccess';
import { networkNow } from '@/lib/time/networkClock';
import { offlineSpendProblem } from '@/lib/world/playMode';
import { addCodes, addOffer, addSale, codesOf, getSale, offersTo, type CopyCode, type OwnGame } from './arcadeStore';
import type { ArcadeGame } from './gameListing';

/** How long an account can still pay a price it was offered, after the author raised it. */
export const OFFER_MS = 30 * 24 * 60 * 60_000;
export const MAX_CODES_AT_ONCE = 50;
export const MAX_CODES = 2000;

interface Ledger { getChain(): SwarmBlock[]; getPendingTransactions(): SwarmTransaction[] }

/** Every payment on the ledger from `buyer` to this game's author that names the game. */
export function paymentsFor(ledger: Ledger, address: string, buyer: string): SwarmTransaction[] {
  const author = address.split('~')[1];
  const isOne = (tx: SwarmTransaction) => tx.type === 'wallet_tip' && tx.from === buyer && tx.to === author
    && tx.meta?.gameSale === address && tx.meta?.assetId === NATIVE_ASSET_ID;
  return [...ledger.getChain().flatMap((block) => block.transactions ?? []), ...ledger.getPendingTransactions()].filter(isOne);
}

/** The author's device quotes its price to an account, and keeps to it when the price goes up. */
export async function offerPrice(game: OwnGame, buyer: string): Promise<void> {
  const now = networkNow();
  if (game.priceSwarm !== null) await addOffer(game.address, buyer, game.priceSwarm, now, now - OFFER_MS);
}

/**
 * The least this account may pay: the price now, or a lower one it was offered
 * lately. The date on a payment can't tell, because the buyer writes it.
 */
export async function leastPrice(game: OwnGame, buyer: string): Promise<number | null> {
  const since = networkNow() - OFFER_MS;
  const offered = (await offersTo(game.address, buyer)).filter(({ at }) => at >= since).map(({ priceSwarm }) => priceSwarm);
  const asked = game.priceSwarm === null ? offered : [game.priceSwarm, ...offered];
  return asked.length ? Math.min(...asked) : null;
}

/** On the author's device: does this account have a copy coming? A payment found for the first time is written down. */
export async function hasCopyComing(game: OwnGame, buyer: string): Promise<boolean> {
  if (await getSale(game.address, buyer)) return true;
  const least = await leastPrice(game, buyer);
  if (least === null) return false;
  const chain = getSwarmChain();
  await chain.whenReady();
  for (const tx of paymentsFor(chain, game.address, buyer)) {
    if (!(Number(tx.amount) >= least - 1e-9) || !(await verifyWalletTip(tx))) continue;
    await addSale({ address: game.address, to: buyer, how: 'swarm', ref: tx.id, at: Date.parse(tx.timestamp) });
    return true;
  }
  return false;
}

/** On the buyer's device: has this account paid for the game already? */
export async function hasPaid(address: string): Promise<boolean> {
  const me = getCurrentUser()?.id;
  if (!me) return false;
  const chain = getSwarmChain();
  await chain.whenReady();
  return paymentsFor(chain, address, me).length > 0;
}

/** Pay for one copy. Never charges twice for the same game. */
export async function payForGame(game: Pick<ArcadeGame, 'address' | 'authorId' | 'authorName' | 'title'>, priceSwarm: number): Promise<void> {
  const pay = async () => {
    const user = getCurrentUser();
    if (!user || isGuestUser(user)) throw new Error('Sign in with an account to buy games.');
    if (user.id === game.authorId) throw new Error('This is your own game.');
    if (await hasPaid(game.address)) return;
    const offline = offlineSpendProblem('buy games');
    if (offline) throw new Error(offline);
    const [{ hydrateNativeWalletPeer }, { sendWalletTip }] = await Promise.all([
      import('@/lib/blockchain/wallets/nativeAddress'), import('@/lib/blockchain/wallets/walletTips'),
    ]);
    // Payments need an account to go to; an author this device never met has only an id.
    await hydrateNativeWalletPeer({ userId: game.authorId, displayName: game.authorName || undefined });
    const sent = await sendWalletTip({
      recipient: game.authorId, assetId: NATIVE_ASSET_ID, amount: priceSwarm, intent: 'transfer',
      message: `Game: ${game.title}`, gameSale: game.address,
    });
    if (!sent) throw new Error('The payment was not made. Nothing was charged.');
  };
  // One at a time, over all of this browser's tabs.
  await (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('swarm-arcade-buy', pay) : pay());
}

/** Letters and digits that can't be mistaken for one another. */
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const CODE_LENGTH = 12;

/** A code as typed, in the form it is stored in, or null when it can't be one. */
export function readCode(typed: string): string | null {
  const plain = typed.toUpperCase().replace(/[\s-]/g, '');
  return plain.length === CODE_LENGTH && [...plain].every((c) => CODE_CHARS.includes(c)) ? plain.match(/.{4}/g)!.join('-') : null;
}

function newCode(): string {
  let code = '';
  while (code.length < CODE_LENGTH) {
    // Bytes past the last whole round of the alphabet would favour its first letters.
    for (const byte of crypto.getRandomValues(new Uint8Array(CODE_LENGTH))) {
      if (byte < 256 - (256 % CODE_CHARS.length) && code.length < CODE_LENGTH) code += CODE_CHARS[byte % CODE_CHARS.length];
    }
  }
  return readCode(code)!;
}

/** Make copy codes for the author to hand out. */
export async function makeCodes(address: string, count: number): Promise<CopyCode[]> {
  if (!Number.isInteger(count) || count < 1 || count > MAX_CODES_AT_ONCE) throw new Error(`Make from 1 to ${MAX_CODES_AT_ONCE} codes at a time.`);
  if ((await codesOf(address)).length + count > MAX_CODES) throw new Error(`A game can have ${MAX_CODES} codes.`);
  const codes = Array.from({ length: count }, (): CopyCode => ({ code: newCode(), address, madeAt: Date.now() }));
  await addCodes(codes);
  return codes;
}
