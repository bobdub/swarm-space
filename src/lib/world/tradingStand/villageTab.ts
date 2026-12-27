/**
 * villageTab — what the villagers spend from the community chest on an evening
 * out: a drink each at the bar, a round at the gaming table, games in the
 * arcade, and when the chest is well filled a gift to the Market Vault.
 *
 * Nobody owns the chest, so the device of any signed-in member who is near the
 * village writes the spend, under an id every device would give it. The ledger
 * holds it once, and every peer checks it against `villageChest.ts`. Devices
 * wait a little, each its own time, so one usually finds it already written.
 *
 * What was served is read back off the ledger, so a glass is only in a
 * villager's hand when the chest has paid for it, and everybody sees the same.
 */
import { useSyncExternalStore } from 'react';
import { EARTH_EPOCH_MS, GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { hash01 } from '@/lib/brain/npc/npcIdentity';
import { PARTY, partyOn } from '@/lib/brain/npc/villagePub';
import { villageNoonSeconds } from '@/lib/brain/npc/villageSchedule';
import { COIN_SWARM } from '@/lib/arcade/coins';
import { DRINKS_MENU, findDrink, type BarDrink } from '@/lib/blockchain/infinity/barTab';
import { CREDIT_TO_SWARM_RATIO, type SwarmTransaction } from '@/lib/blockchain/types';
import { COMMUNITY_POOL, VAULT_CREDITS_CURRENCY, type VaultLedgerSource } from '@/lib/blockchain/poolLedger';
import { networkIso } from '@/lib/time/networkStamp';
import { offlineSpendProblem } from '@/lib/world/playMode';
import { confirmedStandTotals, localStandTotals } from './tradingStandStore';
import { CHEST_SPEND_SHARE, VILLAGE_CHEST_ADDRESS, chestSlot, chestSpendId, chestSpendMeta, type ChestPurpose } from './villageChest';

/** Villagers are a metre tall and drink from small glasses: a tenth of a player's measure, at a tenth of the price. */
export const SMALL_GLASS = 0.1;
/** The most of the chest they let one order cost, so it lasts them several evenings. */
const ORDER_SHARE = 0.2;
/** Machines they play: one each, and one villager looks on. */
const PLAYERS = 3;
/** The chest gives to the vault only while it holds more than this (SWARM), and then this share of it. */
export const GIFT_ABOVE = 20;
const GIFT_SHARE = 0.1;

/** Solar hour each is paid for (the village's clock): when the party is there. */
const DUE: Record<ChestPurpose, number> = { bar: 18.35, drinks: 19, arcade: 20.4, gift: 20.6 };
const PURPOSES = Object.keys(DUE) as ChestPurpose[];
/** The evening is over. Nothing more is bought. */
const LAST_ORDERS_H = 21;
const EVENING_H = 18;
/** Real seconds a device waits at most for another to pay first. */
const WAIT_S = 40;

export interface Evening {
  /** Solar day, as `villagePub.ts` counts it. */
  day: number;
  /** Village solar hour, 18 to 22. */
  hour: number;
  /** The slot all its spends are marked with. */
  slot: number;
}

/** The evening out under way at epoch `seconds`, or null. */
export function eveningAt(seconds: number): Evening | null {
  const u = (seconds - villageNoonSeconds()) / GAME_DAY_SECONDS + 0.5;
  const day = Math.floor(u);
  const hour = (u - day) * 24;
  if (hour < EVENING_H || hour >= 22) return null;
  const began = villageNoonSeconds() + (day + EVENING_H / 24 - 0.5) * GAME_DAY_SECONDS;
  return { day, hour, slot: chestSlot(EARTH_EPOCH_MS + began * 1000) };
}

export interface ChestOrder {
  /** SWARM. */
  cost: number;
  /** Glasses or games. */
  qty: number;
  drink?: BarDrink;
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** What the villagers order with `held` SWARM in the chest, or null when it can't pay for any of it. */
export function chestOrder(purpose: ChestPurpose, held: number, day: number): ChestOrder | null {
  if (purpose === 'gift') return held > GIFT_ABOVE ? { cost: round6(held * GIFT_SHARE), qty: 1 } : null;
  const most = held * CHEST_SPEND_SHARE;
  if (purpose === 'arcade') {
    const qty = Math.min(PLAYERS, Math.floor(most / COIN_SWARM + 1e-9));
    return qty > 0 ? { cost: round6(qty * COIN_SWARM), qty } : null;
  }
  const glass = (d: BarDrink) => d.price * SMALL_GLASS;
  const within = DRINKS_MENU.filter((d) => glass(d) * PARTY <= held * ORDER_SHARE);
  // Something else every evening among what they can afford; else as much of the cheapest as they can.
  const drink = within[Math.floor(hash01(`village:${day}:${purpose}`) * within.length)] ?? DRINKS_MENU[0];
  const qty = Math.min(PARTY, Math.floor(most / glass(drink) + 1e-9));
  return qty > 0 ? { cost: round6(glass(drink) * qty), qty, drink } : null;
}

// ── What the ledger says was served tonight ──────────────────────────────

export interface Served { qty: number; drinkId?: string; atMs: number }
type Tab = Partial<Record<ChestPurpose, Served>>;
const EMPTY: Tab = {};
let tab: Tab = EMPTY;
let tabSlot: number | null = null;
const listeners = new Set<() => void>();

function setTab(next: Tab) {
  tab = next;
  for (const fn of [...listeners]) fn();
}

/** What the ledger says the chest has paid for this evening. */
export const villageTabNow = (): Tab => tab;

/** `villageTabNow`, kept up to date in a component. */
export function useVillageTab(): Tab {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => tab, () => EMPTY);
}

/** The drink in front of the villager in `seat` during `phase` of the evening (`villagePub.ts`), or null. */
export function drinkInHand(t: Tab, seat: number, phase: number): BarDrink | null {
  // It takes what it had at the bar along to the table until the round arrives.
  const served = phase === 0 ? t.bar : phase === 1 ? t.drinks ?? t.bar : undefined;
  return served && seat < served.qty ? findDrink(served.drinkId ?? '') ?? null : null;
}

/** The line in the chat, in the villagers' names. */
export function servedLine(purpose: ChestPurpose, served: Served, day: number): string {
  const party = partyOn(day);
  const drink = findDrink(served.drinkId ?? '')?.name ?? 'something cold';
  if (purpose === 'bar') return `🍺 ${party.slice(0, served.qty).join(', ')} ordered ${drink} at the bar, on the village chest.`;
  // A different one of the four gets the round in every evening.
  if (purpose === 'drinks') return `🍻 ${party[Math.floor(hash01(`village:${day}:round`) * party.length)]} got the table a round of ${drink}, on the village chest.`;
  if (purpose === 'arcade') return `🕹️ ${party.slice(0, served.qty).join(', ')} went up to the arcade for a game, on the village chest.`;
  return '💚 The villagers gave some of their chest to the Market Vault.';
}

/** What an entry says was served. */
function servedBy(entry: SwarmTransaction): Served {
  return {
    qty: Math.max(0, Math.floor(Number(entry.meta?.qty) || 0)),
    drinkId: typeof entry.meta?.drink === 'string' ? entry.meta.drink : undefined,
    atMs: Date.parse(entry.timestamp),
  };
}

function findEntry(chain: VaultLedgerSource & { hasTransaction(id: string): boolean }, id: string, sinceMs: number): SwarmTransaction | undefined {
  if (!chain.hasTransaction(id)) return undefined;
  const waiting = chain.getPendingTransactions().find((tx) => tx.id === id);
  if (waiting) return waiting;
  const blocks = chain.getChain();
  for (let b = blocks.length - 1; b >= 0; b--) {
    const found = blocks[b].transactions?.find((tx) => tx.id === id);
    if (found) return found;
    if (Date.parse(blocks[b].timestamp) < sinceMs) return undefined;
  }
  return undefined;
}

type Chain = VaultLedgerSource & {
  hasTransaction(id: string): boolean;
  addTransaction(tx: SwarmTransaction): void;
  withdrawPending(id: string): boolean;
};

/** Take back spends no block carried in time: peers would refuse them now. */
function dropStale(chain: Chain, slot: number) {
  for (const tx of chain.getPendingTransactions()) {
    if (tx.from === VILLAGE_CHEST_ADDRESS && tx.meta?.villageSpend && Number(tx.meta.slot) < slot - 1) chain.withdrawPending(tx.id);
  }
}

/** Pay for one order from the chest: in SWARM, or in Credits when it has too little SWARM. */
export async function payFromChest(chain: Chain, purpose: ChestPurpose, evening: Evening): Promise<SwarmTransaction | null> {
  const id = chestSpendId(purpose, evening.slot);
  if (chain.hasTransaction(id)) return null;
  // Half of what the mined ledger holds, less what this device knows is on its way out.
  const swarm = Math.min(chain.getConfirmedBalance(VILLAGE_CHEST_ADDRESS), chain.getBalance(VILLAGE_CHEST_ADDRESS));
  const credits = Math.min(confirmedStandTotals(chain, VILLAGE_CHEST_ADDRESS).credits, localStandTotals(chain, VILLAGE_CHEST_ADDRESS).credits);
  let order = chestOrder(purpose, swarm, evening.day);
  const inCredits = !order;
  order ??= chestOrder(purpose, credits / CREDIT_TO_SWARM_RATIO, evening.day);
  if (!order) return null;
  const amount = inCredits ? Math.floor(order.cost * CREDIT_TO_SWARM_RATIO) : order.cost;
  if (!(amount > 0)) return null;
  const { recordEntry } = await import('@/lib/blockchain/memberSignature');
  if (chain.hasTransaction(id)) return null;
  return recordEntry(chain, {
    id, type: inCredits ? 'custom_token_transfer' : 'token_transfer', from: VILLAGE_CHEST_ADDRESS, to: COMMUNITY_POOL, amount,
    timestamp: networkIso(), signature: '', publicKey: VILLAGE_CHEST_ADDRESS, nonce: Date.now(), fee: 0,
    meta: {
      ...chestSpendMeta(purpose, evening.slot), qty: order.qty,
      ...(order.drink ? { drink: order.drink.id } : {}), ...(inCredits ? { currency: VAULT_CREDITS_CURRENCY } : {}),
    },
  });
}

let busy = false;
/** Entries already told in the chat this evening. */
const announced = new Set<string>();

/**
 * Called about once a second while the village is on screen: shows what the
 * ledger says was served tonight, and pays for what is due when this device
 * may. Never throws.
 */
export async function tendVillageTab(seconds: number): Promise<void> {
  const evening = eveningAt(seconds);
  if (!evening) {
    if (tabSlot !== null) { tabSlot = null; setTab(EMPTY); }
    return;
  }
  if (busy) return;
  busy = true;
  try {
    const { getSwarmChain } = await import('@/lib/blockchain/chain');
    const chain = getSwarmChain();
    await chain.whenReady();
    if (tabSlot !== evening.slot) { tabSlot = evening.slot; announced.clear(); setTab(EMPTY); dropStale(chain, evening.slot); }
    const nowMs = EARTH_EPOCH_MS + seconds * 1000;
    for (const purpose of PURPOSES) {
      const late = ((evening.hour - DUE[purpose]) / 24) * GAME_DAY_SECONDS;
      if (late < 0) continue;
      let entry = findEntry(chain, chestSpendId(purpose, evening.slot), nowMs - GAME_DAY_SECONDS * 1000);
      if (!entry && evening.hour < LAST_ORDERS_H && await mayPay(purpose, evening, late)) entry = await payFromChest(chain, purpose, evening) ?? undefined;
      const shown = tab[purpose];
      const served = entry && servedBy(entry);
      // Two devices can order at once: the version a block carries is the one everybody sees.
      if (served?.qty === shown?.qty && served?.drinkId === shown?.drinkId && served?.atMs === shown?.atMs) continue;
      setTab({ ...tab, [purpose]: served });
      if (!entry || !served || announced.has(entry.id)) continue;
      announced.add(entry.id);
      // Someone who comes by later sees the glasses, not old news.
      if (nowMs - served.atMs < 120_000 && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('pub:chat-line', {
          detail: { id: entry.id, author: 'The Bar', text: servedLine(purpose, served, evening.day), ts: served.atMs },
        }));
      }
    }
  } catch (err) {
    console.warn('[villageTab] the evening could not be paid for', err);
  } finally {
    busy = false;
  }
}

/** Whether this device may write a spend now: a signed-in member, online, whose turn to wait is over. */
async function mayPay(purpose: ChestPurpose, evening: Evening, lateSeconds: number): Promise<boolean> {
  if (offlineSpendProblem('pay from the village chest')) return false;
  const [{ getCurrentUser }, { isGuestUser }] = await Promise.all([import('@/lib/auth'), import('@/lib/preview/guestAccess')]);
  const me = getCurrentUser();
  if (!me || isGuestUser(me)) return false;
  return lateSeconds >= hash01(`${me.id}:${purpose}:${evening.slot}`) * WAIT_S;
}

/** Test seam. */
export function _resetVillageTabForTest(): void {
  tabSlot = null;
  busy = false;
  announced.clear();
  setTab(EMPTY);
}
