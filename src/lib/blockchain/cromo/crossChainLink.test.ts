import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';
import type { SwarmBlock } from '../types';

vi.mock('../storage', () => ({ getChainState: async () => null, saveChainState: async () => {}, saveBlock: async () => {} }));
vi.mock('../chainHealthBridge', () => ({ recordBlockAccepted: () => {}, bootstrapChainBridge: () => {}, resolveFork: () => 'accept' }));

type App = Awaited<ReturnType<typeof load>>;

/** The app as a build for `chainId` runs it. Storage names differ per chain, so two builds share one localStorage. */
async function load(chainId: string, salt = '') {
  vi.resetModules();
  vi.stubEnv('VITE_CHAIN_ID', chainId);
  vi.stubEnv('VITE_CHAIN_SALT', salt);
  const [{ CrossChainLink, reportStrand, strandFromReport }, origins, { SwarmChain }, { SWARM_CONFIG }, header, { calculateHash }, bridge] = await Promise.all([
    import('./crossChainLink'), import('./crossChainOrigin'), import('../chain'), import('../types'),
    import('../blockHeader'), import('../crypto'), import('./cromoChainBridge'),
  ]);
  SWARM_CONFIG.difficulty = 1;
  // Genesis hashes do not cover difficulty, so this chain is the real one with easy work.
  const chain = new SwarmChain();
  await chain.whenReady();
  return { chainId, CrossChainLink, reportStrand, strandFromReport, origins, header, calculateHash, bridge, genesis: chain.getChain()[0] };
}

async function person() {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('spki', keys.publicKey));
  const privateKey = arrayBufferToBase64(await crypto.subtle.exportKey('pkcs8', keys.privateKey));
  return { publicKey, privateKey, userId: await computeUserId(publicKey) };
}

class Net {
  devices = new Map<string, Device>();
  log: Array<{ from: string; to: string; message: Record<string, unknown> }> = [];
  private inFlight = new Set<Promise<void>>();
  deliver(from: string, to: string, message: Record<string, unknown>) {
    // Over the wire everything is JSON.
    const copy = JSON.parse(JSON.stringify(message)) as Record<string, unknown>;
    this.log.push({ from, to, message: copy });
    const run: Promise<void> = Promise.resolve().then(() => this.devices.get(to)!.link.receive(from, copy)).finally(() => this.inFlight.delete(run));
    this.inFlight.add(run);
  }
  async quiet() { while (this.inFlight.size) await Promise.all(this.inFlight); }
  async connect(a: Device, b: Device) { a.link.greet(b.id); b.link.greet(a.id); await this.quiet(); }
}

class Device {
  chain: SwarmBlock[];
  link: InstanceType<App['CrossChainLink']>;
  constructor(readonly id: string, readonly app: App, readonly net: Net, readonly who: Awaited<ReturnType<typeof person>>) {
    this.chain = [app.genesis];
    this.link = new app.CrossChainLink({ getChain: () => this.chain, send: (to, message) => net.deliver(id, to, message) });
    net.devices.set(id, this);
  }
  /** A real signed block, `ago` ms old. */
  async block(ago = 0, rewardChain = this.app.chainId, engraved = ''): Promise<SwarmBlock> {
    const parent = this.chain[this.chain.length - 1];
    const at = Date.now() - ago;
    const signer = this.app.header.signerFromKeys(this.who.userId, this.who.publicKey, this.who.privateKey);
    const block: SwarmBlock = {
      index: parent.index + 1, timestamp: new Date(at).toISOString(), previousHash: parent.hash, hash: '', nonce: 0, difficulty: 1, merkleRoot: 'm',
      transactions: [{ id: `r-${this.id}-${parent.index + 1}`, type: 'mining_reward', from: 'system', to: this.who.userId, amount: 1, timestamp: '', signature: '', publicKey: '', nonce: 0, fee: 0, chainId: rewardChain, ...(engraved ? { meta: { engraved } } : {}) }],
      miner: this.who.userId, ...this.app.header.headerFor(parent, at, signer),
    };
    do { block.nonce += 1; block.hash = await this.app.calculateHash(block); } while (!block.hash.startsWith('0'));
    block.producerSignature = await signer.sign(block.hash);
    return block;
  }
  async mine(ago = 0) {
    const block = await this.block(ago);
    this.chain = [...this.chain, block];
    await this.link.mined(block);
    await this.net.quiet();
    return block;
  }
  origin(chainId: string) { return this.app.origins.getOrigin(chainId); }
  braid(chainId: string) { return this.app.origins.getLinkedChains().find((entry) => entry.chainId === chainId)?.braid; }
}

let net: Net;
let swarm: App;
let acme: App;
beforeEach(async () => {
  localStorage.clear();
  net = new Net();
  swarm = await load('SWARM');
  acme = await load('ACME');
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
const device = async (id: string, app: App) => new Device(id, app, net, await person());

describe('cross-chain origin', () => {
  it('is the first block mined by either linked peer, the same on both sides, and never moves', async () => {
    const [ann, bo] = [await device('ann', swarm), await device('bo', acme)];
    await ann.mine(90_000);
    await bo.mine(80_000);
    expect(ann.origin('ACME')).toBeNull();
    await net.connect(ann, bo);
    expect(ann.origin('ACME')).toBeNull();

    const first = await bo.mine();
    expect(ann.origin('ACME')?.block.hash).toBe(first.hash);
    expect(bo.origin('SWARM')?.block.hash).toBe(first.hash);
    expect(ann.origin('ACME')?.minedOn).toBe('ACME');

    await ann.mine();
    await bo.mine();
    ann.link.forget('bo');
    await net.connect(ann, bo);
    await ann.mine();
    expect(ann.origin('ACME')?.block.hash).toBe(first.hash);
    expect(bo.origin('SWARM')?.block.hash).toBe(first.hash);
  });

  it('braids forward from the origin, with one id on both sides', async () => {
    const [ann, bo] = [await device('ann', swarm), await device('bo', acme)];
    for (let i = 0; i < 3; i++) await ann.mine(200_000 - i);
    await net.connect(ann, bo);
    await ann.mine();
    for (let i = 0; i < 2; i++) await bo.mine();
    const [here, there] = [ann.braid('ACME')!, bo.braid('SWARM')!];
    expect(here.cromoId).toBe(there.cromoId);
    // Ann's three earlier blocks are not counted.
    expect(here.strands.map((s) => s.blockCount).sort()).toEqual([1, 2]);
    expect(here.lockedWalletCount).toBe(2);
    expect(here.health).toBe('healthy');
  });

  it('counts every block since the origin, not the last 32', async () => {
    const ann = await device('ann', swarm);
    const block = await ann.block();
    const origin = { genesis: acme.genesis, minedOn: 'SWARM', block };
    const chain = [ann.chain[0], ...Array.from({ length: 60 }, (_, i) => ({ ...block, index: i + 1 }))];
    expect(swarm.reportStrand(chain, 'SWARM', { ...origin, block: { ...block, index: 11 } }).blockCount).toBe(50);
  });

  it('picks one block when both mine at the same moment', async () => {
    const [ann, bo] = [await device('ann', swarm), await device('bo', acme)];
    await net.connect(ann, bo);
    const [a, b] = [await ann.block(1_000), await bo.block()];
    ann.chain = [...ann.chain, a];
    bo.chain = [...bo.chain, b];
    await Promise.all([ann.link.mined(a), bo.link.mined(b)]);
    await net.quiet();
    expect(ann.origin('ACME')?.block.hash).toBe(a.hash);
    expect(bo.origin('SWARM')?.block.hash).toBe(a.hash);
  });

  it('gives a newcomer the origin that already stands', async () => {
    const [ann, bo] = [await device('ann', swarm), await device('bo', acme)];
    await net.connect(ann, bo);
    const first = await ann.mine();
    // Cy is on SWARM with an empty device.
    localStorage.removeItem(swarm.origins.CROSS_CHAIN_STORE_KEY);
    const cy = await device('cy', swarm);
    cy.chain = ann.chain;
    await net.connect(cy, bo);
    await cy.mine();
    expect(cy.origin('ACME')?.block.hash).toBe(first.hash);
  });

  // Devices on one chain share this test's storage, so it is cleared before one of them hears from another.
  it('keeps an origin heard within its own chain once the two chains meet', async () => {
    const [ann, bo, cy, di] = [await device('ann', swarm), await device('bo', acme), await device('cy', swarm), await device('di', acme)];
    await net.connect(ann, bo);
    const first = await ann.mine();
    const origins = [ann.origin('ACME')];
    localStorage.clear();
    await net.connect(ann, cy);
    net.deliver('ann', 'cy', { kind: 'origins', origins });
    await net.quiet();
    expect(cy.origin('ACME')).toBeNull();
    await net.connect(cy, di);
    expect(cy.origin('ACME')?.block.hash).toBe(first.hash);
    expect(di.origin('SWARM')?.block.hash).toBe(first.hash);
  });

  it('uses an origin heard from its own chain on a link that is already open', async () => {
    const [ann, bo, cy, di] = [await device('ann', swarm), await device('bo', acme), await device('cy', swarm), await device('di', acme)];
    await net.connect(ann, bo);
    const first = await ann.mine();
    const origins = [ann.origin('ACME')];
    localStorage.clear();
    await net.connect(cy, di);
    await net.connect(ann, cy);
    expect(cy.origin('ACME')).toBeNull();
    net.deliver('ann', 'cy', { kind: 'origins', origins });
    await net.quiet();
    await cy.mine();
    expect(cy.origin('ACME')?.block.hash).toBe(first.hash);
    expect(di.origin('SWARM')?.block.hash).toBe(first.hash);
  });

  it('tells connected peers on its own chain as soon as an origin is settled', async () => {
    const [ann, bo, cy] = [await device('ann', swarm), await device('bo', acme), await device('cy', swarm)];
    await net.connect(ann, cy);
    await net.connect(ann, bo);
    const first = await bo.mine();
    const told = net.log.filter(({ from, to, message }) => from === 'ann' && to === 'cy' && message.kind === 'origins');
    expect(told.map(({ message }) => (message.origins as Array<{ block: SwarmBlock }>)[0].block.hash)).toEqual([first.hash]);
  });

  it('passes an origin along its own chain through a peer that never met the other one', async () => {
    const [ann, bo, cy, dee, eve] = [await device('ann', swarm), await device('bo', acme), await device('cy', swarm), await device('dee', swarm), await device('eve', swarm)];
    await net.connect(ann, bo);
    const first = await ann.mine();
    const origins = [ann.origin('ACME')];
    localStorage.clear();
    await net.connect(ann, cy);
    await net.connect(cy, dee);
    net.deliver('ann', 'cy', { kind: 'origins', origins });
    await net.quiet();
    await net.connect(cy, eve);
    const told = (from: string, to: string) => net.log.filter((sent) => sent.from === from && sent.to === to && sent.message.kind === 'origins')
      .map(({ message }) => (message.origins as Array<{ block: SwarmBlock }>)[0].block.hash);
    expect(told('cy', 'dee')).toEqual([first.hash]);
    expect(told('cy', 'eve')).toEqual([first.hash]);
    expect(told('cy', 'ann')).toEqual([]);
  });

  it('links a chain to SWARM only', async () => {
    const other = await load('OTHER');
    const [bo, eve] = [await device('bo', acme), await device('eve', other)];
    await net.connect(bo, eve);
    await bo.mine();
    await eve.mine();
    expect(acme.origins.getLinkedChains()).toEqual([]);
    expect(net.log.every(({ message }) => message.kind === 'hello')).toBe(true);
  });

  it('does not mix two chains that share a name', async () => {
    const twin = await load('ACME', 'another');
    const [ann, bo, eve] = [await device('ann', swarm), await device('bo', acme), await device('eve', twin)];
    await net.connect(ann, bo);
    const first = await ann.mine();
    localStorage.removeItem(acme.origins.CROSS_CHAIN_STORE_KEY);
    await net.connect(ann, eve);
    await eve.mine();
    expect(ann.origin('ACME')?.block.hash).toBe(first.hash);
    expect(eve.origin('SWARM')).toBeNull();
  });

  it('refuses a block that does not prove itself', async () => {
    const [ann, bo] = [await device('ann', swarm), await device('bo', acme)];
    const good = { genesis: acme.genesis, minedOn: 'ACME', block: await bo.block() };
    const read = swarm.origins.readOrigin;
    expect(await read(good)).not.toBeNull();
    expect(await read({ ...good, minedOn: 'SWARM' })).toBeNull();
    expect(await read({ ...good, minedOn: 'OTHER' })).toBeNull();
    expect(await read({ ...good, block: { ...good.block, index: 7 } })).toBeNull();
    expect(await read({ ...good, block: { ...good.block, producerSignature: (await ann.block()).producerSignature } })).toBeNull();
    expect(await read({ ...good, genesis: { ...acme.genesis, network: { ...acme.genesis.network!, name: 'Forged' } } })).toBeNull();
    expect(await read({ ...good, block: await bo.block(0, 'ACME', 'x'.repeat(swarm.origins.MAX_ORIGIN_BLOCK_CHARS)) })).toBeNull();
    expect(await read(null)).toBeNull();
  });

  it('refuses an old block offered as a new origin', async () => {
    const [ann, bo] = [await device('ann', swarm), await device('bo', acme)];
    await net.connect(ann, bo);
    await bo.link.mined(await bo.block(10 * 60_000));
    await net.quiet();
    expect(ann.origin('ACME')).toBeNull();
  });

  it('counts a wallet as locked only when its signature checks out here', async () => {
    const [ann, bo] = [await device('ann', swarm), await device('bo', acme)];
    const block = await bo.block();
    const producer = { ...block.producer!, index: block.index, hash: block.hash, signature: block.producerSignature! };
    const report = { headHash: block.hash, blockCount: 1, producers: [producer] };
    expect((await swarm.strandFromReport(report, 'g'))!.anchors[0].isLockedAuthority).toBe(true);
    const forged = { ...report, producers: [{ ...producer, signature: (await ann.block()).producerSignature! }] };
    expect((await swarm.strandFromReport(forged, 'g'))!.anchors[0].isLockedAuthority).toBe(false);
    expect(await swarm.strandFromReport({ ...report, blockCount: 0 }, 'g')).toBeNull();
    expect(await swarm.strandFromReport(null, 'g')).toBeNull();
  });

  it('never feeds the same-chain braids that label mined blocks', async () => {
    const [ann, bo] = [await device('ann', swarm), await device('bo', acme)];
    await net.connect(ann, bo);
    await ann.mine();
    await bo.mine();
    expect(ann.braid('ACME')).toBeDefined();
    expect(swarm.bridge.getPeerBraids()).toEqual([]);
    expect(acme.bridge.getPeerBraids()).toEqual([]);
  });

  it('pins SWARM to its real first block', () => {
    expect(swarm.genesis.hash).toBe(swarm.origins.SWARM_GENESIS_HASH);
  });
});
