/**
 * What SwarmScan and the token pages read: this device's own copy of the
 * ledger and its token store. Read-only. It never repairs a token, opens a
 * vault or asks a peer, so looking at a page changes nothing.
 */
import { get } from "@/lib/store";
import type { User } from "@/types";
import { getSwarmChain } from "./chain";
import { CREATOR_CURRENCY_PREFIX, CREATOR_VAULT_PREFIX } from "./creatorMarketLedger";
import { getCreatorVault } from "./creatorVault";
import { getAllProfileTokens } from "./storage";
import type { CreatorToken, CreatorVault, SwarmBlock, SwarmTransaction } from "./types";
import { CREATOR_TIP_ASSET_PREFIX, CREATOR_TOKEN_DECIMALS } from "./wallets/creatorTokenTips";

/** A ledger entry and the block that carries it; no block while it waits to be mined. */
export interface ScanEntry {
  tx: SwarmTransaction;
  block: SwarmBlock | null;
}

export interface ScanLedger {
  /** Newest first. */
  blocks: SwarmBlock[];
  /** Newest first, waiting entries at the top. */
  entries: ScanEntry[];
}

export async function readScanLedger(): Promise<ScanLedger> {
  const chain = getSwarmChain();
  await chain.whenReady();
  const blocks = [...chain.getChain()].reverse();
  const entries: ScanEntry[] = [];
  const seen = new Set<string>();
  const add = (tx: SwarmTransaction, block: SwarmBlock | null) => {
    if (seen.has(tx.id)) return;
    seen.add(tx.id);
    entries.push({ tx, block });
  };
  // Mined entries first, so one that is still listed as waiting shows its block.
  for (const block of blocks) for (const tx of [...(block.transactions ?? [])].reverse()) add(tx, block);
  const mined = entries.splice(0);
  for (const tx of [...chain.getPendingTransactions()].reverse()) add(tx, null);
  return { blocks, entries: [...entries, ...mined] };
}

/** The token id in a contract address: `swarm://<id>`, still encoded or not, or the bare id. */
export function tokenIdFromContract(contract: string | undefined): string {
  let text = (contract ?? "").trim();
  if (/%[0-9a-f]{2}/i.test(text)) {
    try { text = decodeURIComponent(text); } catch { /* not encoded after all */ }
  }
  return text.replace(/^swarm:\/\/(home\/token\/)?/i, "").replace(/\/+$/, "").trim();
}

export const tokenPath = (tokenId: string): string => `/token/${encodeURIComponent(tokenId)}`;

/** The creator token an entry is about, or null. NFT entries carry a `tokenId` too, but have no contract. */
export function creatorTokenOf(tx: SwarmTransaction): string | null {
  const meta = tx.meta ?? {};
  const text = (value: unknown) => (typeof value === "string" && value ? value : null);
  switch (tx.type) {
    case "profile_token_deploy":
    case "creator_token_deploy":
      return text(tx.tokenId);
    case "token_mint":
      return meta.profileToken === true ? text(tx.tokenId) : null;
    case "creator_token_buy":
    case "creator_token_sell":
    case "creator_token_earnings_withdraw":
    case "creator_vault_split":
      return text(meta.tokenId) ?? text(tx.tokenId);
  }
  for (const [value, prefix] of [
    [meta.assetId, CREATOR_TIP_ASSET_PREFIX],
    [meta.currency, CREATOR_CURRENCY_PREFIX],
    [tx.to, CREATOR_VAULT_PREFIX],
    [tx.from, CREATOR_VAULT_PREFIX],
  ] as const) {
    if (typeof value === "string" && value.startsWith(prefix) && value.length > prefix.length) return value.slice(prefix.length);
  }
  return null;
}

export interface ScanToken {
  tokenId: string;
  contract: string;
  name: string;
  ticker: string;
  /** Null until the deployment has reached this ledger: a record from a peer proves nothing about its owner. */
  owner: string | null;
  supply: number;
  maxSupply: number;
  decimals: number;
  deployedAt: string;
  description?: string;
  closed: boolean;
  /** False when only the deployment on the ledger is known, so `supply` is the opening supply. */
  synced: boolean;
  vault: CreatorVault | null;
}

/** A token as the store and the ledger know it. Its deployment on the ledger decides whose it is. */
export function buildScanToken(
  tokenId: string, stored: readonly CreatorToken[], entries: readonly ScanEntry[], vault: CreatorVault | null,
): ScanToken | null {
  if (!tokenId) return null;
  const deploys = entries.filter(({ tx }) =>
    (tx.type === "profile_token_deploy" || tx.type === "creator_token_deploy") && tx.tokenId === tokenId);
  // Newest first, so the last one is the first deployment.
  const deploy = deploys[deploys.length - 1]?.tx;
  const token = stored.find((t) => t.tokenId === tokenId && (!deploy || t.userId === deploy.from));
  if (!token && !deploy) return null;
  const meta = deploy?.meta ?? {};
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
  const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  const ticker = token?.ticker ?? text(meta.ticker) ?? "Unnamed";
  return {
    tokenId,
    contract: `swarm://${tokenId}`,
    name: token?.name ?? text(meta.tokenName) ?? ticker,
    ticker,
    owner: deploy?.from ?? null,
    supply: count(token?.supply ?? meta.initialSupply),
    maxSupply: count(token?.maxSupply ?? meta.maxSupply),
    decimals: CREATOR_TOKEN_DECIMALS,
    deployedAt: token?.deployedAt ?? deploy!.timestamp,
    description: token?.description,
    closed: Boolean(token?.closedAt || vault?.closed),
    synced: Boolean(token),
    vault,
  };
}

export async function loadScanToken(contract: string | undefined, ledger: ScanLedger): Promise<ScanToken | null> {
  const tokenId = tokenIdFromContract(contract);
  if (!tokenId) return null;
  const [stored, vault] = await Promise.all([getAllProfileTokens(), getCreatorVault(tokenId)]);
  return buildScanToken(tokenId, stored, ledger.entries, vault);
}

export type ScanHit =
  | { kind: "block"; block: SwarmBlock }
  | { kind: "tx"; entry: ScanEntry }
  | { kind: "token"; tokenId: string };

/** A block by height or hash, a transaction by id, or a token by contract. */
export async function searchLedger(text: string, ledger: ScanLedger): Promise<ScanHit | null> {
  const query = text.trim();
  if (!query) return null;
  if (/^\d+$/.test(query)) {
    const block = ledger.blocks.find((b) => b.index === Number(query));
    if (block) return { kind: "block", block };
  }
  const hash = query.toLowerCase();
  const byHash = ledger.blocks.find((b) => b.hash.toLowerCase() === hash);
  if (byHash) return { kind: "block", block: byHash };
  const entry = ledger.entries.find(({ tx }) => tx.id === query);
  if (entry) return { kind: "tx", entry };
  const token = await loadScanToken(query, ledger);
  return token ? { kind: "token", tokenId: token.tokenId } : null;
}

/** What this device calls a member, or null when it has never met them. */
export async function memberName(userId: string): Promise<string | null> {
  const user = await get<User>("users", userId).catch(() => undefined);
  return user?.displayName?.trim() || (user?.username?.trim() ? `@${user.username.trim()}` : null);
}
