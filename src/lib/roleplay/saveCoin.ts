/**
 * A saved game kept inside a coin.
 *
 * When a Dragon-Master with an account saves, the save is sealed in one of
 * their own mined SWARM coins, as Brain chat history is (`chatCoinWrap.ts`),
 * and an entry on the chain records it: which coin, which game, the hash of
 * the save and the accounts of everyone playing. The coin stays in the
 * Dragon-Master's wallet. Saving the same game again uses the same coin.
 *
 * The players still get their copy over the room, as before; the coin is
 * what brings the save back to a browser that lost its own.
 */
import { getAll, put } from '@/lib/store';
import { assertStorageWritable } from '@/lib/storage/quotaGuard';
import { networkIso } from '@/lib/time/networkStamp';
import { getSwarmChain } from '@/lib/blockchain/chain';
import { generateTransactionId } from '@/lib/blockchain/crypto';
import { recordEntry } from '@/lib/blockchain/memberSignature';
import { hydrateMinedWalletCoins } from '@/lib/blockchain/minedWalletCoins';
import type { SwarmCoin, SwarmTransaction } from '@/lib/blockchain/types';
import type { SavedGame } from './savedGame';

export const GAME_WRAP_WEIGHT = 10;
/** Accounts named in the chain's record of a save. */
const MAX_NAMED = 32;

const holds = (coin: SwarmCoin, userId: string, gameId: string): boolean =>
  coin.ownerId === userId && coin.status === 'wallet' && coin.wrappedGame?.gameId === gameId;

const isFree = (c: SwarmCoin, userId: string): boolean =>
  c.ownerId === userId && c.status === 'wallet' && !c.locked && !c.vaultAddress && c.fillState !== 'spent' && c.kind !== 'media'
  && !c.firstArtifactNftId && !c.wrappedChat && !c.wrappedGame
  && (c.wrappedTokens?.length ?? 0) === 0 && (c.wrappedChemicals?.length ?? 0) === 0 && (c.payloadEntries?.length ?? 0) === 0
  && Number.isFinite(c.weight) && Number.isFinite(c.maxWeight) && c.weight + GAME_WRAP_WEIGHT <= c.maxWeight;

/** The same text for the same save on every device, whatever order its records were heard in. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join()}]`;
  if (!value || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join()}}`;
}

export async function saveHash(save: SavedGame): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(save)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** One at a time: two saves in a row must not each take a coin. */
let last: Promise<unknown> = Promise.resolve();

/**
 * Seal `save` in the coin that already holds this game, or in a free one.
 * With `onlyIfHeld`, a game no coin holds is left alone, and null comes back.
 * Throws with a sentence for the player when there is no coin to use.
 */
export function sealSaveInCoin(userId: string, save: SavedGame, players: readonly string[], onlyIfHeld = false): Promise<SwarmCoin | null> {
  const work = last.then(() => seal(userId, save, players, onlyIfHeld));
  last = work.catch(() => undefined);
  return work;
}

async function seal(userId: string, save: SavedGame, players: readonly string[], onlyIfHeld: boolean): Promise<SwarmCoin | null> {
  await assertStorageWritable();
  let coins = await getAll<SwarmCoin>('swarmCoins');
  let coin = coins.find((c) => holds(c, userId, save.id));
  if (!coin && onlyIfHeld) return null;
  // The copy in the coin is never older than one it already holds.
  if (coin?.wrappedGame && coin.wrappedGame.savedAt >= save.at) return coin;
  if (!coin && !coins.some((c) => isFree(c, userId))) {
    await hydrateMinedWalletCoins(userId);
    coins = await getAll<SwarmCoin>('swarmCoins');
  }
  coin ??= coins.find((c) => isFree(c, userId));
  if (!coin) throw new Error('You need 1 free mined SWARM coin to keep a saved game in. Mine one on the Node page or pick one up on the Peer Market.');

  const hash = await saveHash(save);
  const named = [...new Set(players)].filter((id) => id && id !== userId).slice(0, MAX_NAMED);
  if (!coin.wrappedGame) coin.weight += GAME_WRAP_WEIGHT;
  coin.wrappedGame = { gameId: save.id, savedAt: save.at, savedBy: userId, hash, players: named, save };
  await put('swarmCoins', coin);

  const unsigned: SwarmTransaction = {
    id: generateTransactionId(),
    type: 'coin_transfer',
    from: userId,
    to: userId,
    timestamp: networkIso(),
    signature: '',
    publicKey: userId,
    nonce: Date.now(),
    fee: 0,
    meta: {
      kind: 'roleplay_save_wrap', coinId: coin.coinId, gameId: save.id, savedAt: save.at, hash, players: named,
      lines: save.tale.length, over: save.over, coinWeightAfter: coin.weight,
    },
  };
  const transaction = await recordEntry(getSwarmChain(), unsigned);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('blockchain-transaction', { detail: transaction }));
  return coin;
}

/** The saved games in this member's coins, as they were sealed; read them with `readSave`. */
export async function savesInCoins(userId: string): Promise<unknown[]> {
  const coins = await getAll<SwarmCoin>('swarmCoins');
  return coins.filter((c) => c.ownerId === userId && c.status === 'wallet' && c.wrappedGame).map((c) => c.wrappedGame!.save);
}
