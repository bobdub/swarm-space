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
import { addCodes, addSale, codesOf, getSale, type CopyCode, type OwnGame } from './arcadeStore';
import type { ArcadeGame } from './gameListing';

/** A price that was raised still counts this long for a payment dated before the change. */
export const OLD_PRICE_MS = 30 * 24 * 60 * 60_000;
/** And for one made this soon after it, by somebody who was just being offered the old price. */
export const OFFER_GRACE_MS = 10 * 60_000;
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

/** Whether this payment covers what the author asked when it was made. */
export function coversPrice({ priceSwarm, earlier }: Pick<OwnGame, 'priceSwarm' | 'earlier'>, tx: SwarmTransaction, now: number): boolean {
  const paidAt = Date.parse(tx.timestamp);
  const asked = [
    ...(priceSwarm === null ? [] : [priceSwarm]),
    ...earlier.filter(({ until }) => paidAt <= until + OFFER_GRACE_MS && now - until <= OLD_PRICE_MS).map((old) => old.priceSwarm),
  ];
  return asked.length > 0 && Number(tx.amount) >= Math.min(...asked) - 1e-9;
}

/** On the author's device: does this account have a copy coming? A payment found for the first time is written down. */
export async function hasCopyComing(game: OwnGame, buyer: string): Promise<boolean> {
  if (await getSale(game.address, buyer)) return true;
  const chain = getSwarmChain();
  await chain.whenReady();
  for (const tx of paymentsFor(chain, game.address, buyer)) {
    if (!coversPrice(game, tx, networkNow()) || !(await verifyWalletTip(tx))) continue;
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
