import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SwarmBlock, SwarmTransaction } from '@/lib/blockchain/types';
import { RpcChainMismatchError } from '@/lib/blockchain/wallets/publicRpcValidation';

const world = vi.hoisted(() => ({ blocks: [] as unknown[], tokens: [] as unknown[], vault: null as unknown, rpc: null as Error | null }));
vi.mock('@/components/TopNavigationBar', () => ({ TopNavigationBar: () => null }));
vi.mock('@/lib/blockchain/chain', () => ({ getSwarmChain: () => ({ whenReady: async () => {}, getChain: () => world.blocks, getPendingTransactions: () => [] }) }));
vi.mock('@/lib/blockchain/storage', () => ({ getAllProfileTokens: async () => world.tokens }));
vi.mock('@/lib/blockchain/creatorVault', () => ({ getCreatorVault: async () => world.vault, vaultPrice: () => 0.8 }));
vi.mock('@/lib/store', () => ({ get: async () => undefined }));
vi.mock('@/lib/blockchain/wallets/swarmEvmNetwork', async (original) => ({
  ...(await original<typeof import('@/lib/blockchain/wallets/swarmEvmNetwork')>()),
  verifySwarmPublicRpc: async () => { if (world.rpc) throw world.rpc; },
}));

import SwarmScan from '../SwarmScan';
import TokenPage from '../TokenPage';

const ID = 'nft-1790000000000-abc123def';
const at = '2026-12-29T00:00:00.000Z';
const deploy: SwarmTransaction = {
  id: 'tx-deploy', type: 'profile_token_deploy', from: 'ana', to: 'ana', tokenId: ID, amount: 100, timestamp: at,
  signature: '', publicKey: '', nonce: 0, fee: 0, meta: { tokenName: 'Ana Coin', ticker: 'ANA', maxSupply: 10000, initialSupply: 4000 },
};
const block = (index: number, transactions: SwarmTransaction[]): SwarmBlock => ({
  index, timestamp: at, transactions, previousHash: `hash${index - 1}`, hash: `hash${index}`, nonce: 0, difficulty: 1, merkleRoot: '',
});

function Where() { return <output data-testid="where">{useLocation().pathname}</output>; }
const open = (path: string) => render(
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/SwarmScan/:kind?/:value?" element={<SwarmScan />} />
        <Route path="/token/:contract" element={<TokenPage />} />
      </Routes>
      <Where />
    </MemoryRouter>
  </QueryClientProvider>,
);
const where = () => screen.getByTestId('where').textContent;

beforeEach(() => { world.blocks = [block(0, []), block(1, [deploy])]; world.tokens = []; world.vault = null; world.rpc = null; });
afterEach(cleanup);

it('shows the network, the recent ledger and a link to a token', async () => {
  open('/SwarmScan');
  expect(await screen.findByText('Creator token deploy')).toBeTruthy();
  expect(screen.getByText('100 ANA')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'View token' }).getAttribute('href')).toBe(`/token/${ID}`);
  expect(screen.getByRole('note').textContent).toContain('as this device holds it');
  expect(screen.getByText('74747 (0x123fb)')).toBeTruthy();
  expect(screen.getByText('https://swarm-space.lovable.app/SwarmScan')).toBeTruthy();
  expect(screen.getByText('swarm://home/SwarmScan')).toBeTruthy();
});

it('says whether the public RPC is reachable, down or another chain', async () => {
  open('/SwarmScan');
  expect(await screen.findByText('Reachable')).toBeTruthy();
  cleanup();
  world.rpc = new Error('down');
  open('/SwarmScan');
  expect(await screen.findByText('Unreachable')).toBeTruthy();
  cleanup();
  world.rpc = new RpcChainMismatchError('0x1');
  open('/SwarmScan');
  expect(await screen.findByText('Chain ID mismatch')).toBeTruthy();
});

it('searches for a block, a transaction and a token, each at its own address', async () => {
  open('/SwarmScan');
  const search = (text: string) => {
    fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
    fireEvent.submit(screen.getByRole('search'));
  };
  search('hash1');
  expect(await screen.findByText('1 transaction')).toBeTruthy();
  expect(where()).toBe('/SwarmScan/block/1');
  search('tx-deploy');
  expect(await screen.findByText('Transaction ID')).toBeTruthy();
  expect(where()).toBe('/SwarmScan/tx/tx-deploy');
  search('nope');
  expect(await screen.findByText('Nothing found on this device')).toBeTruthy();
  search(`swarm://${ID}`);
  expect(await screen.findByRole('heading', { name: 'Ana Coin' })).toBeTruthy();
  expect(where()).toBe(`/token/${ID}`);
});

it.each([ID, encodeURIComponent(`swarm://${ID}`)])('opens a token at /token/%s', async (contract) => {
  world.vault = { tokenId: ID, creatorUserId: 'ana', buybackReserve: 20, stabilityFloor: 20, creatorEarnings: 0, communityContributed: 0,
    totalDeposited: 50, lifetimeBuybacks: 0, circulatingSupply: 100, currentTier: 0, updatedAt: at };
  open(`/token/${contract}`);
  expect(await screen.findByRole('heading', { name: 'Ana Coin' })).toBeTruthy();
  expect(screen.getByText(`swarm://${ID}`)).toBeTruthy();
  // The test page is its own deployment, so its link stays there.
  expect(screen.getByText(`${window.location.origin}/token/${ID}`)).toBeTruthy();
  expect(screen.queryByText(`swarm://home/token/${ID}`)).toBeNull();
  expect(screen.getByText('Creator market')).toBeTruthy();
  expect(screen.getByText('Creator token deploy')).toBeTruthy();
});

it('says the owner is not confirmed without the deployment', async () => {
  world.blocks = [block(0, [])];
  world.tokens = [{ tokenId: ID, userId: 'mallory', name: 'Ana Coin', ticker: 'ANA', supply: 1, maxSupply: 2, deployedAt: at }];
  open(`/token/${ID}`);
  expect(await screen.findByText(/Not confirmed/)).toBeTruthy();
  expect(screen.queryByText(/mallory/)).toBeNull();
});

it('says a token has not reached this device', async () => {
  open('/token/nft-unknown');
  expect(await screen.findByText('Token not found on this device')).toBeTruthy();
});
