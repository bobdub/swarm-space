/**
 * holdActions — everything a person does with bounties, airdrops, drops and vaults.
 *
 * Locking sends the whole amount from the wallet to a hold as an ordinary
 * signed transfer. Bounties and airdrops are paid by the creator's device,
 * the only one that can open the hold's key. A drop's key lies in its record,
 * so its finder signs the transfer: it can be made only once, because the
 * ledger never lets a hold spend more than it has.
 *
 * All but a vault needs an open link to a peer, so what is claimed
 * is seen. Only its owner can move anything out of a vault.
 */
import { formatUnits } from 'ethers';
import { CHAIN_ID } from "@/lib/blockchain/network";
import { getCachedPrivateKey, getCurrentUser } from '@/lib/auth';
import { getSwarmChain } from '@/lib/blockchain/chain';
import type { SwarmTransaction } from '@/lib/blockchain/types';
import { CREATOR_TOKEN_DECIMALS, creatorTipAssetId, creatorTokenUnits } from '@/lib/blockchain/wallets/creatorTokenTips';
import { nativeWalletAddress } from '@/lib/blockchain/wallets/nativeAddress';
import { signWalletTip } from '@/lib/blockchain/wallets/tipSignature';
import { broadcastTip, getWalletTipAssets, receiveWalletTip, sendWalletTip, type TipAsset } from '@/lib/blockchain/wallets/walletTips';
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { isGuestUser } from '@/lib/preview/guestAccess';
import { MICROS } from '@/lib/roleplay/vaultPool';
import { networkNow } from '@/lib/time/networkClock';
import { networkIso } from '@/lib/time/networkStamp';
import { isOnlinePlay } from '@/lib/world/playMode';
import { makeHoldKey, openHoldKey, sealHoldKey, type HoldKey } from './holdKeys';
import {
  activeBounties, airdropEnded, airdropsOf, campaignView, canReclaim, dropView, isAirdropOpen, isBountyOpen, isDropOpen, lostClaims,
  holdStepOf, owedClaims, pendingEntries, vaultHoldings, type CampaignView, type HoldStep, type VaultHolding,
} from './holdLedger';
import { MAX_TRIES, acceptRecords, entriesOf, getHoldRecord, hydrateHolds, listCampaigns, listDrops, listPageVaults, listVaults, notifyHolds, removeRecords } from './holdStore';
import {
  MAX_ACTIVE_BOUNTIES, poolTotal, signRecord,
  type AdventureVaultRecord, type Airdrop, type AnyCampaign, type AnyVaultRecord, type Bounty, type DropBody, type Entry, type PageVaultRecord, type RecordBody, type Signer, type TokenDrop,
} from './records';

/** Most drops one player may have lying about. */
export const MAX_OPEN_DROPS = 20;
export const GAME_DAY_MS = GAME_DAY_SECONDS * 1000;

export interface CreatorTokenRef { tokenId: string; ticker: string }

async function member(action: string, alone = false): Promise<Signer> {
  const user = getCurrentUser();
  if (!user?.publicKey || isGuestUser(user)) throw new Error(`Sign in to ${action}.`);
  if (!alone && !isOnlinePlay()) throw new Error(`Connect to a peer to ${action}. Nothing was moved.`);
  const privateKey = await getCachedPrivateKey();
  if (!privateKey) throw new Error('Your wallet is locked. Sign in again to unlock it.');
  await Promise.all([hydrateHolds(), getSwarmChain().whenReady()]);
  return { id: user.id, publicKey: user.publicKey, privateKey };
}

/** One change to a hold at a time, over all of this browser's tabs. */
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const locked = () => (typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request('swarm-token-holds', fn) as Promise<T> : fn());
  const run = turn.then(locked, locked);
  turn = run.catch(() => undefined);
  return run;
}

/** Keep the record, which holds the key, then lock the tokens; without the lock the record goes again. */
async function lockInto(body: RecordBody & { holdId: string }, who: Signer, assetId: string, amount: number) {
  const record = await signRecord(body, who);
  if ((await acceptRecords(record, 'here')).length === 0) throw new Error('This could not be created. Nothing was moved.');
  try {
    await sendWalletTip({ recipient: '', assetId, amount, intent: 'transfer', hold: { id: body.holdId, ref: record.id } });
  } catch (err) {
    // Only when the ledger really has nothing: the key must outlive any tokens sent to it.
    if (!getSwarmChain().getPendingTransactions().some((tx) => tx.to === body.holdId)) await removeRecords([record.id]);
    throw err;
  }
  notifyHolds();
  return record;
}

// ── Paying out of a hold ────────────────────────────────────────────────

/** A place in the ledger's per-sender order that is always the same for one person, so nobody is paid twice. */
function nonceFor(userId: string): number {
  return 1000 + parseInt(userId.slice(0, 12), 16);
}

async function payOut(p: {
  hold: HoldKey; ref: string; step: HoldStep; to: string; id: string; nonce: number; amount: number; message?: string;
  /** What the wallet and the bell call it. */
  intent?: 'tip' | 'transfer';
  /** What the lock said about the asset. */
  assetMeta: Record<string, unknown>; tokenId?: string;
}): Promise<SwarmTransaction> {
  const tx = await signWalletTip({
    id: p.id, type: 'wallet_tip', from: p.hold.id, to: p.to, amount: p.amount, chainId: CHAIN_ID, tokenId: p.tokenId,
    timestamp: networkIso(), nonce: p.nonce, fee: 0, signature: '', publicKey: p.hold.publicKey,
    meta: {
      ...p.assetMeta, intent: p.intent ?? 'transfer', message: p.message ?? null, holdStep: p.step, holdRef: p.ref,
      fromAddress: await nativeWalletAddress(p.hold.id), toAddress: await nativeWalletAddress(p.to),
    },
  }, p.hold.privateKey);
  if (!await receiveWalletTip(tx)) throw new Error('The ledger did not accept this. The tokens may already have gone to someone else.');
  await broadcastTip(tx).catch(() => undefined);
  notifyHolds();
  return tx;
}

async function payFromCampaign(c: AnyCampaign, who: Signer, step: 'pay' | 'reclaim', to: string, amount: number): Promise<void> {
  const hold = await openHoldKey(c, who.privateKey);
  await payOut({
    hold, ref: c.id, step, to, amount, tokenId: c.tokenId,
    id: `hold:${c.id}:${step === 'pay' ? to : 'reclaim'}`,
    nonce: step === 'pay' ? nonceFor(to) : 1,
    message: c.type === 'bounty' && step === 'pay' ? c.name : undefined,
    assetMeta: {
      assetId: creatorTipAssetId(c.tokenId), ticker: c.ticker, creatorUserId: c.ownerId,
      amountUnits: creatorTokenUnits(amount).toString(), openingUnits: '0',
    },
  });
}

function viewOf<C extends AnyCampaign>(campaign: C, ownerId?: string): CampaignView<C> {
  if (ownerId && campaign.ownerId !== ownerId) throw new Error('Only its creator can do this.');
  return campaignView(getSwarmChain(), campaign);
}

// ── Bounties ────────────────────────────────────────────────────────────

async function newCampaign(token: CreatorTokenRef, reward: number, slots: number, who: Signer) {
  const total = poolTotal(reward, slots);
  if (total === null) throw new Error('Check the reward and the number of people. Tokens have at most 6 decimal places.');
  const hold = await makeHoldKey();
  return {
    total,
    body: {
      ownerId: who.id, createdAt: networkNow(), holdId: hold.id, holdPublicKey: hold.publicKey,
      sealedKey: await sealHoldKey(hold, who.privateKey), tokenId: token.tokenId, ticker: token.ticker, reward, slots,
    },
  };
}

export function createBounty(token: CreatorTokenRef, input: { name: string; task: string; done: string; reward: number; slots: number }): Promise<Bounty> {
  return inTurn(async () => {
    const who = await member('create a bounty');
    if (activeBounties(getSwarmChain(), who.id).length >= MAX_ACTIVE_BOUNTIES) throw new Error(`You can have ${MAX_ACTIVE_BOUNTIES} active bounties at a time.`);
    const { total, body } = await newCampaign(token, input.reward, input.slots, who);
    return await lockInto({
      type: 'bounty', ...body, name: input.name.trim(), task: input.task.trim(), done: input.done.trim(),
    }, who, creatorTipAssetId(token.tokenId), total) as Bounty;
  });
}

export async function submitBounty(bounty: Bounty, note: string): Promise<Entry> {
  const who = await member('submit to a bounty');
  if (bounty.ownerId === who.id) throw new Error("You can't submit to your own bounty.");
  const view = viewOf(bounty);
  if (!isBountyOpen(view)) throw new Error('This bounty is no longer open.');
  if (view.paid.has(who.id)) throw new Error('You already completed this bounty.');
  if (pendingEntries(view).some((e) => e.ownerId === who.id)) throw new Error('Your submission is already waiting for the creator.');
  if (entriesOf(bounty.id).filter((e) => e.ownerId === who.id).length >= MAX_TRIES) throw new Error(`A bounty can be tried ${MAX_TRIES} times.`);
  return enter(bounty, note.trim(), who);
}

async function enter(campaign: AnyCampaign, note: string, who: Signer): Promise<Entry> {
  const entry = await signRecord({ type: 'entry', ownerId: who.id, createdAt: networkNow(), campaignId: campaign.id, note }, who);
  if ((await acceptRecords(entry, 'here')).length === 0) throw new Error('This could not be sent. Try again in a moment.');
  return entry;
}

/** Accept a submission: pays the participant from the hold and closes one place. */
export function acceptSubmission(bounty: Bounty, entry: Entry): Promise<void> {
  return inTurn(async () => {
    const who = await member('accept a submission');
    const view = viewOf(bounty, who.id);
    if (!isBountyOpen(view)) throw new Error('This bounty is no longer open.');
    if (!pendingEntries(view).some((e) => e.id === entry.id)) throw new Error('This submission was already answered.');
    await payFromCampaign(bounty, who, 'pay', entry.ownerId, bounty.reward);
  });
}

export function declineSubmission(bounty: Bounty, entry: Entry): Promise<void> {
  return inTurn(async () => {
    const who = await member('decline a submission');
    if (!pendingEntries(viewOf(bounty, who.id)).some((e) => e.id === entry.id)) throw new Error('This submission was already answered.');
    await acceptRecords(await signRecord({ type: 'decline', ownerId: who.id, createdAt: networkNow(), campaignId: bounty.id, entryId: entry.id }, who), 'here');
  });
}

export function cancelBounty(bounty: Bounty): Promise<void> {
  return inTurn(async () => {
    const who = await member('cancel a bounty');
    if (!isBountyOpen(viewOf(bounty, who.id))) throw new Error('This bounty is no longer open.');
    await acceptRecords(await signRecord({ type: 'cancel', ownerId: who.id, createdAt: networkNow(), campaignId: bounty.id }, who), 'here');
  });
}

/** Bring what is left of a cancelled bounty or an ended airdrop back to the creator's wallet. Claims made in time are paid first. */
export function reclaim(campaign: AnyCampaign): Promise<number> {
  return inTurn(async () => {
    const who = await member('reclaim tokens');
    if (!canReclaim(viewOf(campaign, who.id))) throw new Error('There is nothing to reclaim yet.');
    if (campaign.type === 'airdrop') await payOwed(campaign, who);
    const { left } = viewOf(campaign);
    if (left > 0) await payFromCampaign(campaign, who, 'reclaim', who.id, left);
    return left;
  });
}

// ── Airdrops ────────────────────────────────────────────────────────────

export function createAirdrop(token: CreatorTokenRef, input: { slots: number; reward: number; gameDays: number }): Promise<Airdrop> {
  return inTurn(async () => {
    const who = await member('create an airdrop');
    if (airdropsOf(getSwarmChain(), who.id).some((v) => isAirdropOpen(v))) throw new Error('You already have an airdrop running.');
    const { total, body } = await newCampaign(token, input.reward, input.slots, who);
    return await lockInto({
      type: 'airdrop', ...body, gameDays: input.gameDays, endsAt: body.createdAt + input.gameDays * GAME_DAY_MS,
    }, who, creatorTipAssetId(token.tokenId), total) as Airdrop;
  });
}

export async function claimAirdrop(airdrop: Airdrop): Promise<Entry> {
  const who = await member('claim an airdrop');
  if (airdrop.ownerId === who.id) throw new Error("You can't claim your own airdrop.");
  const view = viewOf(airdrop);
  if (view.paid.has(who.id) || view.entries.some((e) => e.ownerId === who.id)) throw new Error('You already claimed this airdrop.');
  if (airdropEnded(view)) throw new Error('This airdrop has ended.');
  if (!isAirdropOpen(view)) throw new Error('Every place in this airdrop is taken.');
  return enter(airdrop, '', who);
}

async function payOwed(airdrop: Airdrop, who: Signer): Promise<void> {
  for (const e of owedClaims(viewOf(airdrop))) await payFromCampaign(airdrop, who, 'pay', e.ownerId, airdrop.reward);
}

/** On the creator's own device: pay the airdrop claims that have come in. Quiet when the wallet is locked or nobody is near. */
export async function settleAirdrops(): Promise<void> {
  const me = getCurrentUser();
  if (!me || !isOnlinePlay()) return;
  const owing = () => airdropsOf(getSwarmChain(), me.id).filter((v) => owedClaims(v).length > 0);
  if (owing().length === 0) return;
  await inTurn(async () => {
    const who = await member('pay an airdrop').catch(() => null);
    if (who?.id !== me.id) return;
    for (const { campaign } of owing()) await payOwed(campaign, who);
  });
}

// ── Vaults ────────────────────────────────────────────────────

/**
 * `micros` of an asset as a transfer out of a hold names it: like the transfer
 * that brought it in, with exact token units where the asset has them. A
 * wallet's own rounding may leave a hold a few units short of a round amount,
 * so the last payout takes what is there.
 */
function outOf({ lock, units: there }: VaultHolding, micros: number, holdId: string): { amount: number; tokenId?: string; assetMeta: Record<string, unknown> } {
  const { assetId, ticker, creatorUserId, currency, decimals, amountUnits, tipFormat } = lock.meta ?? {};
  const assetMeta: Record<string, unknown> = {
    assetId, ticker, creatorUserId,
    ...(currency !== undefined ? { currency } : {}),
    ...(decimals !== undefined ? { decimals } : {}),
    ...(tipFormat !== undefined ? { tipFormat, weight: 'hollow' } : {}),
    ...(lock.tokenId ? { openingUnits: '0' } : {}),
  };
  if (amountUnits === undefined) return { amount: Math.min(micros / MICROS, getSwarmChain().getSpendableBalance(holdId)), assetMeta };
  const places = lock.tokenId ? CREATOR_TOKEN_DECIMALS : Number(decimals ?? 18);
  const wanted = BigInt(micros) * 10n ** BigInt(places) / BigInt(MICROS);
  const units = wanted < there ? wanted : there;
  return { amount: Number(formatUnits(units, places)), tokenId: lock.tokenId, assetMeta: { ...assetMeta, amountUnits: units.toString() } };
}

/** Lock `amount` in the vault, or in a new one when there is none yet: a hosted page's when `page` names one. */
export function storeInVault(vault: AdventureVaultRecord | null, assetId: string, amount: number): Promise<AdventureVaultRecord>;
export function storeInVault(vault: PageVaultRecord | null, assetId: string, amount: number, page: string): Promise<PageVaultRecord>;
export function storeInVault(vault: AnyVaultRecord | null, assetId: string, amount: number, page?: string): Promise<AnyVaultRecord> {
  return inTurn(async () => {
    const who = await member('store rewards', true);
    if (vault) {
      if (vault.ownerId !== who.id) throw new Error('Only its owner can do this.');
      await sendWalletTip({ recipient: '', assetId, amount, intent: 'transfer', hold: { id: vault.holdId, ref: vault.id } });
      notifyHolds();
      return vault;
    }
    const hold = await makeHoldKey();
    const body = {
      ownerId: who.id, createdAt: networkNow(), holdId: hold.id, holdPublicKey: hold.publicKey,
      sealedKey: await sealHoldKey(hold, who.privateKey),
    };
    return await lockInto(page ? { type: 'page-vault', ...body, page } : { type: 'vault', ...body }, who, assetId, amount) as AnyVaultRecord;
  });
}

/** Names a payout out of a vault. The ledger takes each name once. */
export const vaultPayId = (vaultId: string, id: string): string => `vault:${vaultId}:${id}`;

/** Send some of the vault to a winner, or as a tip to whoever its owner gives it to. The same `id` never pays twice. */
export function payFromVault(vault: AnyVaultRecord, p: { id: string; nonce: number; to: string; assetId: string; micros: number; gift?: boolean }): Promise<void> {
  return inTurn(async () => {
    const who = await member('pay from the vault', true);
    const held = vaultHoldings(getSwarmChain(), vault).find((h) => h.assetId === p.assetId);
    if (!held) throw new Error('The vault holds none of this.');
    const out = outOf(held, p.micros, vault.holdId);
    await payOut({
      hold: await openHoldKey(vault, who.privateKey), ref: vault.id, step: 'pay', to: p.to,
      id: vaultPayId(vault.id, p.id), nonce: p.nonce, intent: p.gift ? 'tip' : 'transfer',
      message: vault.type === 'page-vault' ? `Won on swarm://${vault.page}` : p.gift ? 'A gift in a Roleplay adventure' : 'Won in a Roleplay adventure',
      ...out, assetMeta: { ...out.assetMeta, holdOwner: vault.ownerId, ...(vault.type === 'page-vault' ? { holdPage: vault.page } : {}) },
    });
  });
}

/** Bring what is left of the vault back to its owner's wallet, except what is still owed to winners (micros, by asset). */
export function emptyVault(vault: AnyVaultRecord, owed: Readonly<Record<string, number>> = {}): Promise<Array<{ assetId: string; ticker: string; micros: number }>> {
  return inTurn(async () => {
    const who = await member('empty the vault', true);
    const back: Array<{ assetId: string; ticker: string; micros: number }> = [];
    let hold: HoldKey | null = null;
    for (const h of vaultHoldings(getSwarmChain(), vault)) {
      const micros = h.left - (owed[h.assetId] ?? 0);
      if (micros <= 0) continue;
      hold ??= await openHoldKey(vault, who.privateKey);
      // Below zero: a win's place in the vault's order is the time it was won, and the ledger takes one payment per place.
      await payOut({
        hold, ref: vault.id, step: 'reclaim', to: who.id, id: `vault:${vault.id}:${crypto.randomUUID()}`, nonce: -Date.now(), ...outOf(h, micros, vault.holdId),
      });
      back.push({ assetId: h.assetId, ticker: h.ticker, micros });
    }
    return back;
  });
}

// ── Drops in the world ──────────────────────────────────────────────────

/** What can be dropped: every asset with a balance that the ledger can move. Credits have no ledger to lock them on. */
export async function droppableAssets(userId: string): Promise<TipAsset[]> {
  return (await getWalletTipAssets(userId)).filter((a) => a.kind !== 'credits' && a.balance > 0 && !a.unavailable);
}

export function openDrops(ownerId?: string): TokenDrop[] {
  const ledger = getSwarmChain();
  return listDrops().filter((d) => (!ownerId || d.ownerId === ownerId) && isDropOpen(dropView(ledger, d)));
}

export function dropTokens(asset: TipAsset, amount: number, spot: Pick<DropBody, 'world' | 'dir' | 'lift'>): Promise<TokenDrop> {
  return inTurn(async () => {
    const who = await member('drop tokens');
    if (openDrops(who.id).length >= MAX_OPEN_DROPS) throw new Error(`You can have ${MAX_OPEN_DROPS} drops lying about at a time.`);
    const hold = await makeHoldKey();
    return await lockInto({
      type: 'drop', ownerId: who.id, createdAt: networkNow(), holdId: hold.id, holdPublicKey: hold.publicKey,
      holdPrivateKey: hold.privateKey, assetId: asset.id, ticker: asset.ticker, amount, ...spot,
    }, who, asset.id, amount) as TokenDrop;
  });
}

/** Pick up a drop, or take back one's own. */
export function claimDrop(drop: TokenDrop): Promise<void> {
  return inTurn(async () => {
    const who = await member('pick up a drop');
    const { lock, claim } = dropView(getSwarmChain(), drop);
    if (claim) throw new Error('Someone else picked this up first.');
    if (!lock?.meta) throw new Error('This drop is still arriving. Try again in a moment.');
    const { assetId, ticker, creatorUserId, currency, decimals, amountUnits, tipFormat } = lock.meta;
    const assetMeta: Record<string, unknown> = { assetId, ticker, creatorUserId };
    if (currency !== undefined) assetMeta.currency = currency;
    if (decimals !== undefined) assetMeta.decimals = decimals;
    if (amountUnits !== undefined) assetMeta.amountUnits = amountUnits;
    if (tipFormat !== undefined) Object.assign(assetMeta, { tipFormat, weight: 'hollow' });
    if (lock.tokenId) assetMeta.openingUnits = '0';
    await payOut({
      hold: { id: drop.holdId, publicKey: drop.holdPublicKey, privateKey: drop.holdPrivateKey },
      ref: drop.id, step: 'claim', to: who.id, id: `drop:${drop.id}:${who.id}`, nonce: 1,
      amount: drop.amount, assetMeta, tokenId: lock.tokenId,
    });
  });
}

/** Let go of claims a block has already given to someone else. Returns the drops this person lost. */
export function dropLostClaims(): TokenDrop[] {
  const chain = getSwarmChain();
  const me = getCurrentUser()?.id;
  const lost: TokenDrop[] = [];
  for (const tx of lostClaims(chain)) {
    if (!chain.withdrawPending(tx.id) || tx.to !== me) continue;
    const drop = getHoldRecord(String(tx.meta?.holdRef));
    if (drop?.type === 'drop') lost.push(drop);
  }
  if (lost.length > 0) notifyHolds();
  return lost;
}

/** Tokens of this account still locked in holds, and drops it picked up or took back that no block holds yet. */
export async function lockedHolds(userId: string): Promise<{ campaigns: number; drops: number; vaults: number; pageVaults: string[]; claims: number }> {
  await Promise.all([hydrateHolds(), getSwarmChain().whenReady()]);
  return {
    campaigns: listCampaigns().filter((c) => c.ownerId === userId && viewOf(c).left > 0).length,
    drops: openDrops(userId).length,
    vaults: listVaults(userId).filter((v) => vaultHoldings(getSwarmChain(), v).some((h) => h.left > 0)).length,
    /** The pages whose vault still holds something. */
    pageVaults: listPageVaults(userId).filter((v) => vaultHoldings(getSwarmChain(), v).some((h) => h.left > 0)).map((v) => v.page),
    claims: getSwarmChain().getPendingTransactions().filter((tx) => tx.to === userId && holdStepOf(tx) === 'claim').length,
  };
}
