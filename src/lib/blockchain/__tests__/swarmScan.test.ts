import { beforeEach, expect, it, vi } from 'vitest';
import type { CreatorToken, SwarmBlock, SwarmTransaction } from '../types';

const held = vi.hoisted(() => ({ blocks: [] as unknown[], pending: [] as unknown[], tokens: [] as unknown[] }));
vi.mock('../chain', () => ({ getSwarmChain: () => ({ whenReady: async () => {}, getChain: () => held.blocks, getPendingTransactions: () => held.pending }) }));
vi.mock('../storage', () => ({ getAllProfileTokens: async () => held.tokens }));
vi.mock('../creatorVault', () => ({ getCreatorVault: async () => null }));

import { creatorTokenOf, loadScanToken, readScanLedger, searchLedger, tokenIdFromContract } from '../swarmScan';

const ID = 'nft-1790000000000-abc123def';
const tx = (over: Partial<SwarmTransaction>): SwarmTransaction => ({
  id: 'tx-1', type: 'token_transfer', from: 'ana', to: 'bo', amount: 1, timestamp: '2026-12-29T00:00:00.000Z',
  signature: '', publicKey: '', nonce: 0, fee: 0, ...over,
});
const block = (index: number, transactions: SwarmTransaction[]): SwarmBlock => ({
  index, timestamp: '2026-12-29T00:00:00.000Z', transactions, previousHash: `h${index - 1}`, hash: `H${index}`,
  nonce: 0, difficulty: 1, merkleRoot: '',
});
const deploy = tx({ id: 'dep', type: 'profile_token_deploy', from: 'ana', to: 'ana', tokenId: ID, amount: 100,
  meta: { tokenName: 'Ana Coin', ticker: 'ANA', maxSupply: 10000, initialSupply: 4000 } });
const stored = (over: Partial<CreatorToken>): CreatorToken => ({
  tokenId: ID, userId: 'ana', name: 'Ana Coin', ticker: 'ANA', supply: 5000, maxSupply: 10000, deployedAt: '2026-12-29T00:00:00.000Z', ...over,
});

beforeEach(() => {
  held.blocks = [block(0, []), block(1, [deploy]), block(2, [tx({ id: 'a' }), tx({ id: 'b' })])];
  held.pending = [tx({ id: 'b' }), tx({ id: 'waiting' })];
  held.tokens = [];
});

it('lists the newest first, with waiting entries on top and none twice', async () => {
  const ledger = await readScanLedger();
  expect(ledger.blocks.map((b) => b.index)).toEqual([2, 1, 0]);
  expect(ledger.entries.map((e) => [e.tx.id, e.block?.index ?? null])).toEqual([['waiting', null], ['b', 2], ['a', 2], ['dep', 1]]);
});

it('reads a contract however the link wrote it', () => {
  for (const text of [ID, `swarm://${ID}`, encodeURIComponent(`swarm://${ID}`), ` swarm://${ID}/ `, `swarm://home/token/${ID}`]) {
    expect(tokenIdFromContract(text)).toBe(ID);
  }
  expect(tokenIdFromContract('%E0%A4%A')).toBe('%E0%A4%A');
  expect(tokenIdFromContract(undefined)).toBe('');
});

it('finds blocks by height and hash, transactions by id and tokens by contract', async () => {
  const ledger = await readScanLedger();
  expect(await searchLedger(' 1 ', ledger)).toMatchObject({ kind: 'block', block: { index: 1 } });
  expect(await searchLedger('h2', ledger)).toMatchObject({ kind: 'block', block: { index: 2 } });
  expect(await searchLedger('waiting', ledger)).toMatchObject({ kind: 'tx', entry: { block: null } });
  expect(await searchLedger(`swarm://${ID}`, ledger)).toEqual({ kind: 'token', tokenId: ID });
  expect(await searchLedger('99', ledger)).toBeNull();
  expect(await searchLedger('  ', ledger)).toBeNull();
});

it('knows a token from its deployment alone, and says its supply is the opening one', async () => {
  expect(await loadScanToken(ID, await readScanLedger())).toMatchObject({
    name: 'Ana Coin', ticker: 'ANA', owner: 'ana', supply: 4000, maxSupply: 10000, decimals: 6, contract: `swarm://${ID}`, synced: false,
  });
});

it('takes the owner from the ledger, not from a record that claims the same contract', async () => {
  held.tokens = [stored({ userId: 'mallory', name: 'Fake', supply: 1 }), stored({})];
  expect(await loadScanToken(ID, await readScanLedger())).toMatchObject({ owner: 'ana', name: 'Ana Coin', supply: 5000, synced: true });
  held.tokens = [stored({ userId: 'mallory', name: 'Fake' })];
  expect(await loadScanToken(ID, await readScanLedger())).toMatchObject({ owner: 'ana', name: 'Ana Coin', synced: false });
});

it('does not name an owner while the deployment is missing', async () => {
  held.blocks = [block(0, [])];
  held.tokens = [stored({ userId: 'mallory' })];
  expect(await loadScanToken(ID, await readScanLedger())).toMatchObject({ owner: null, name: 'Ana Coin' });
});

it('finds no token for an unknown contract', async () => {
  expect(await loadScanToken('nft-unknown', await readScanLedger())).toBeNull();
  expect(await loadScanToken('', await readScanLedger())).toBeNull();
});

it('links only entries about a creator token, never NFTs', () => {
  expect(creatorTokenOf(deploy)).toBe(ID);
  expect(creatorTokenOf(tx({ type: 'creator_token_buy', meta: { tokenId: ID } }))).toBe(ID);
  expect(creatorTokenOf(tx({ type: 'wallet_tip', tokenId: ID, meta: { assetId: `creator:${ID}` } }))).toBe(ID);
  expect(creatorTokenOf(tx({ type: 'custom_token_transfer', meta: { currency: `CREATOR:${ID}` } }))).toBe(ID);
  expect(creatorTokenOf(tx({ to: `vault:creator:${ID}` }))).toBe(ID);
  expect(creatorTokenOf(tx({ type: 'nft_mint', tokenId: 'nft-2' }))).toBeNull();
  expect(creatorTokenOf(tx({}))).toBeNull();
});
