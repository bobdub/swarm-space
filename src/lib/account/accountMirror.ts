/**
 * accountMirror — a member's own devices keep each other up to date.
 *
 * Devices signed in to one account meet on the mesh like any two peers. Once
 * each has proved it holds the account's key (`mesh.provenUserId`), they swap
 * what the account keeps off the chain: Credits (`creditAccount.ts`), supplies
 * (`remix/harvestedInventory.ts`), tools already made (`craftedTools.ts`), and
 * friends, favourites, tasks and other small records (`accountRecords.ts`).
 * Each of those joins in any order and any number of times, so a message lost
 * or sent twice does no harm.
 *
 * Nothing here is ever sent to, or taken from, a peer who hasn't proved to be
 * this same account. Both devices have to be online together, unlocked.
 *
 *   hi    I am here (repeated until answered; versions without this ignore it)
 *   have  ids of the Credits entries I hold
 *   want  the ones of those I lack
 *   state the entries wanted, then rows, supplies and made tools; small records
 */
import { networkScoped } from '@/lib/blockchain/network';
import { acceptBagRows, bagRowsFor, hydrateHarvestedInventory, subscribeHarvested } from '@/lib/remix/harvestedInventory';
import { addMadeTools, listMadeTools } from '@/lib/world/craftedTools';
import { acceptAccountRecords, accountRecords } from './accountRecords';
import { acceptCreditState, creditStateFor } from './creditAccount';

export const ACCOUNT_CHANNEL = networkScoped('account:mirror');
export const MIRROR_TICK_MS = 5_000;
const HI_AGAIN_MS = 30_000;
/** An answer this late isn't coming: greet the device afresh. */
const ANSWER_MS = 60_000;
/** Changes in a burst (chopping, a trade's several entries) go out together. */
const BURST_MS = 250;
const IDS_PER_MESSAGE = 1_000;
const ENTRIES_PER_MESSAGE = 200;
const RECORDS_PER_MESSAGE = 100;
/** With no other device here, edits are still noted this often, so they carry about the right time. */
const NOTE_ALONE_MS = 60_000;

export interface AccountMesh {
  send: (channel: string, peerId: string, payload: unknown) => Promise<boolean>;
  onMessage: (channel: string, handler: (peerId: string, payload: unknown) => void) => () => void;
  getConnectedPeerIds: () => string[];
  /** The user id this peer proved on its current connection. */
  provenUserId: (peerId: string) => string | undefined;
}

/** The account's data on this device. */
export interface AccountData {
  credits: typeof creditStateFor;
  acceptCredits: typeof acceptCreditState;
  bag: typeof bagRowsFor;
  acceptBag: typeof acceptBagRows;
  tools: typeof listMadeTools;
  acceptTools: typeof addMadeTools;
  records: (userId: string) => ReturnType<typeof accountRecords>;
  acceptRecords: (userId: string, raw: unknown) => ReturnType<typeof acceptAccountRecords>;
}

const localData: AccountData = {
  credits: creditStateFor,
  acceptCredits: acceptCreditState,
  bag: bagRowsFor,
  acceptBag: acceptBagRows,
  tools: listMadeTools,
  acceptTools: addMadeTools,
  records: (userId) => accountRecords(userId),
  acceptRecords: (userId, raw) => acceptAccountRecords(userId, raw),
};

interface OwnDevice {
  saidHiAt: number;
  greeted: boolean;
  /** Pages of ids still to be answered; null before any were sent. */
  waiting: number | null;
  askedAt: number;
  /** Entries it holds, as far as we know. */
  holds: Set<string>;
  /** The last state it was sent, to stay quiet while nothing changes. */
  sent: string;
  /** Which edit of each small record it holds. */
  records: Map<string, string>;
}

const recordKey = (r: { kind?: unknown; id?: unknown }) => `${r.kind}:${r.id}`;
const editOf = (r: { at?: unknown; look?: unknown }) => `${r.at}:${r.look ?? ''}`;
const strings = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string').slice(0, IDS_PER_MESSAGE) : []);

export class AccountMirror {
  private devices = new Map<string, OwnDevice>();
  private account: string | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private burst: ReturnType<typeof setTimeout> | null = null;
  private notedAt = -Infinity;

  constructor(
    private mesh: AccountMesh,
    /** The signed-in member; null for guests and signed-out visitors. */
    private member: () => string | null,
    private data: AccountData = localData,
    private now: () => number = Date.now,
  ) {}

  /** Listen, and look for own devices every few seconds. */
  start(): () => void {
    const off = this.mesh.onMessage(ACCOUNT_CHANNEL, (peerId, payload) => { void this.receive(peerId, payload); });
    const timer = setInterval(() => { void this.tick(); }, MIRROR_TICK_MS);
    void this.tick();
    return () => { off(); clearInterval(timer); if (this.burst) clearTimeout(this.burst); };
  }

  tick(): Promise<void> {
    return this.inTurn(async () => {
      const me = this.follow();
      if (!me) return;
      const ready: string[] = [];
      for (const peerId of this.mesh.getConnectedPeerIds()) {
        if (this.mesh.provenUserId(peerId) !== me) continue;
        const device = this.deviceFor(peerId);
        if (!device.greeted) {
          if (this.now() - device.saidHiAt < HI_AGAIN_MS) continue;
          device.saidHiAt = this.now();
          await this.tell(peerId, { kind: 'hi' });
        } else if (device.waiting === null) {
          await this.sendIds(peerId, me, device);
        } else if (device.waiting === 0) {
          await this.sendChanges(peerId, me, device);
          ready.push(peerId);
        } else if (this.now() - device.askedAt > ANSWER_MS) {
          this.devices.delete(peerId);
        }
      }
      await this.sendRecords(me, ready);
    });
  }

  /** Something changed here: tell the other devices shortly. */
  soon(): void {
    this.burst ??= setTimeout(() => { this.burst = null; void this.tick(); }, BURST_MS);
  }

  receive(peerId: string, raw: unknown): Promise<void> {
    return this.inTurn(async () => {
      const me = this.follow();
      const msg = raw as { kind?: unknown; ids?: unknown; credits?: unknown; entries?: unknown; bag?: unknown; tools?: unknown; records?: unknown; of?: unknown } | null;
      if (!me || !msg || typeof msg !== 'object' || this.mesh.provenUserId(peerId) !== me) return;
      const device = this.deviceFor(peerId);
      if (msg.kind === 'hi') {
        // A repeated hi means it started over, so it may no longer hold what it did.
        const again = device.greeted && device.waiting !== null;
        if (again) this.devices.set(peerId, { ...fresh(), greeted: true, saidHiAt: this.now() });
        if (!device.greeted || again) await this.tell(peerId, { kind: 'hello' });
        this.deviceFor(peerId).greeted = true;
      } else if (msg.kind === 'hello') {
        device.greeted = true;
      } else if (msg.kind === 'have') {
        const held = new Set((await this.data.credits(me)).entries.map((tx) => tx.id));
        const ids = strings(msg.ids);
        for (const id of ids) if (held.has(id)) device.holds.add(id);
        await this.tell(peerId, { kind: 'want', ids: ids.filter((id) => !held.has(id)), of: ids });
      } else if (msg.kind === 'want') {
        const lacks = new Set(strings(msg.ids));
        for (const id of strings(msg.of)) if (!lacks.has(id)) device.holds.add(id);
        if (device.waiting) device.waiting -= 1;
        if (device.waiting === 0) await this.sendChanges(peerId, me, device);
      } else if (msg.kind === 'state') {
        const entries = Array.isArray(msg.entries) ? msg.entries.slice(0, ENTRIES_PER_MESSAGE) : [];
        for (const tx of entries as { id?: unknown }[]) if (typeof tx?.id === 'string') device.holds.add(tx.id);
        if (entries.length > 0 || msg.credits) await this.data.acceptCredits(me, { rows: msg.credits, entries });
        if (msg.bag) await this.data.acceptBag(me, msg.bag);
        if (msg.tools) this.data.acceptTools(me, strings(msg.tools));
        if (Array.isArray(msg.records)) {
          const records = msg.records.slice(0, RECORDS_PER_MESSAGE) as ({ kind?: unknown; id?: unknown; at?: unknown; look?: unknown } | null)[];
          await this.data.acceptRecords(me, records);
          for (const r of records) if (r) device.records.set(recordKey(r), editOf(r));
        }
      }
    });
  }

  private async sendIds(peerId: string, me: string, device: OwnDevice): Promise<void> {
    const ids = (await this.data.credits(me)).entries.map((tx) => tx.id);
    const pages = Math.max(1, Math.ceil(ids.length / IDS_PER_MESSAGE));
    device.waiting = pages;
    device.askedAt = this.now();
    for (let i = 0; i < pages; i++) {
      await this.tell(peerId, { kind: 'have', ids: ids.slice(i * IDS_PER_MESSAGE, (i + 1) * IDS_PER_MESSAGE) });
    }
  }

  private async sendChanges(peerId: string, me: string, device: OwnDevice): Promise<void> {
    const { rows, entries } = await this.data.credits(me);
    const bag = this.data.bag(me);
    const tools = this.data.tools(me);
    const lacking = entries.filter((tx) => !device.holds.has(tx.id));
    const state = JSON.stringify([rows, bag?.revision ?? null, tools]);
    if (lacking.length === 0 && state === device.sent) return;
    // Entries first: the rows only add up once the other device has them all.
    for (let i = 0; i < lacking.length; i += ENTRIES_PER_MESSAGE) {
      const page = lacking.slice(i, i + ENTRIES_PER_MESSAGE);
      if (!await this.tell(peerId, { kind: 'state', entries: page })) return;
      for (const tx of page) device.holds.add(tx.id);
    }
    if (await this.tell(peerId, { kind: 'state', credits: rows, ...(bag ? { bag: bag.rows } : {}), tools })) device.sent = state;
  }

  /** Small records each device lacks, or has an older one of. */
  private async sendRecords(me: string, peerIds: string[]): Promise<void> {
    const wait = peerIds.length > 0 ? MIRROR_TICK_MS - 1_000 : NOTE_ALONE_MS;
    if (this.now() - this.notedAt < wait) return;
    this.notedAt = this.now();
    const records = await this.data.records(me);
    for (const peerId of peerIds) {
      const device = this.devices.get(peerId);
      const lacking = device ? records.filter((r) => editOf(r) !== device.records.get(recordKey(r))) : [];
      for (let i = 0; device && i < lacking.length; i += RECORDS_PER_MESSAGE) {
        const page = lacking.slice(i, i + RECORDS_PER_MESSAGE);
        if (!await this.tell(peerId, { kind: 'state', records: page })) break;
        for (const r of page) device.records.set(recordKey(r), editOf(r));
      }
    }
  }

  /** Forget devices that left, and all of them when someone else signs in. */
  private follow(): string | null {
    const me = this.member();
    if (me !== this.account) { this.account = me; this.devices.clear(); this.notedAt = -Infinity; }
    for (const peerId of [...this.devices.keys()]) if (this.mesh.provenUserId(peerId) !== me) this.devices.delete(peerId);
    return me;
  }

  private deviceFor(peerId: string): OwnDevice {
    let device = this.devices.get(peerId);
    if (!device) this.devices.set(peerId, device = fresh());
    return device;
  }

  /** Send, or forget the device so it is greeted again. */
  private async tell(peerId: string, payload: unknown): Promise<boolean> {
    const ok = await this.mesh.send(ACCOUNT_CHANNEL, peerId, payload).catch(() => false);
    if (!ok) this.devices.delete(peerId);
    return ok;
  }

  private inTurn(work: () => Promise<void>): Promise<void> {
    const run = this.queue.then(work).catch((err) => { console.warn('[AccountMirror]', err); });
    this.queue = run;
    return run;
  }
}

const fresh = (): OwnDevice => ({ saidHiAt: -Infinity, greeted: false, waiting: null, askedAt: 0, holds: new Set(), sent: '', records: new Map() });

/** Keep this member's other devices up to date over `mesh`. */
export async function startAccountMirror(mesh: AccountMesh): Promise<() => void> {
  const [{ getCurrentUser }, { isGuestUser }] = await Promise.all([import('@/lib/auth'), import('@/lib/preview/guestAccess')]);
  await hydrateHarvestedInventory();
  const mirror = new AccountMirror(mesh, () => {
    const user = getCurrentUser();
    return user && !isGuestUser(user) ? user.id : null;
  });
  const stop = mirror.start();
  // Gathers and trades reach the other device at once, not on the next look.
  const offBag = subscribeHarvested(() => mirror.soon());
  const onCredits = () => mirror.soon();
  window.addEventListener('credit-transaction', onCredits);
  return () => { stop(); offBag(); window.removeEventListener('credit-transaction', onCredits); };
}
