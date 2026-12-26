/**
 * accountCoins — the chains in one member's wallet: the one they deployed and
 * those they added, as their devices tell each other (`account/recordKinds.ts`).
 *
 * The coin's signed genesis goes along, since that is what makes it the same
 * chain: a device that signed one of its own would mine a different chain.
 */
import { getAll, get, put } from "../store";
import type { SignedRosterRecord } from "./cellChain/roster";
import type { DeployedCoin } from "./types";

export interface AccountCoin { coin: DeployedCoin; genesis?: SignedRosterRecord }
type Row = DeployedCoin & { id: string };

async function coinChains() {
  const [{ getCellChains }, { coinChainCellId }] = await Promise.all([import("./cellChain/cellChains"), import("./coinChainMining")]);
  return { chains: getCellChains(), cellId: coinChainCellId };
}

export async function accountCoins(userId: string): Promise<Map<string, AccountCoin>> {
  const rows = (await getAll<Row>("deployedCoins")).filter((c) => c.deployerUserId === userId || c.addedBy?.includes(userId));
  if (rows.length === 0) return new Map();
  const { chains, cellId } = await coinChains();
  return new Map(rows.map(({ id: _id, addedBy: _here, ...coin }) => {
    const genesis = chains.genesis(cellId(coin.coinId));
    return [coin.coinId, { coin, ...(genesis ? { genesis } : {}) }];
  }));
}

export async function takeAccountCoin(userId: string, coinId: string, { coin, genesis }: AccountCoin): Promise<void> {
  const held = await get<Row>("deployedCoins", coinId);
  const addedBy = coin.deployerUserId === userId ? held?.addedBy : [...new Set([...(held?.addedBy ?? []), userId])];
  await put("deployedCoins", { ...coin, id: coinId, ...(addedBy ? { addedBy } : {}) });
  if (genesis) {
    const { chains, cellId } = await coinChains();
    await chains.setGenesis(cellId(coinId), genesis);
  }
  const { dismissChainOffer, listChainOffers } = await import("./coinChainShare");
  if (listChainOffers(userId).some((o) => o.coin.coinId === coinId)) dismissChainOffer(userId, coinId);
}
