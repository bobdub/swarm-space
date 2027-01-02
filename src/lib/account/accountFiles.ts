/**
 * accountFiles — the pictures, sounds and other files of a member's site drafts
 * follow the drafts to their other devices.
 *
 * A draft travels as a small record that names its files by hash
 * (`recordKinds.ts`). A device that lacks one asks its own other devices for
 * it, one file at a time, and keeps it only when the bytes have that hash.
 * Files go over the direct link to a device that proved to be this account and
 * nowhere else: they are too large for the parcels other peers carry
 * (`accountParcels.ts`), so for them the two devices must meet.
 *
 *   want  a file, by its hash
 *   file  its bytes; no `data` when it isn't here
 */
import { sharesFiles, waitToShare } from '@/lib/p2p/backgroundSharing';
import { networkScoped } from '@/lib/blockchain/network';
import { arrayBufferToBase64, base64ToArrayBuffer } from '@/lib/crypto';
import { PartInbox, sendInParts } from '@/lib/p2p/messageParts';
import { MEDIA_FILE_MAX_BYTES } from '@/lib/sites/siteDocument';
import { acceptDraftFile, draftFile, filesDraftsLack } from '@/lib/sites/siteStore';
import type { AccountMesh } from './accountMirror';

export const FILES_CHANNEL = networkScoped('account:files');
const TICK_MS = 5_000;
/** Nothing more came for this long: the answer isn't coming. */
const SILENCE_MS = 30_000;
/** A device that didn't have a file may have got it since. */
const ASK_AGAIN_MS = 10 * 60_000;
const MAX_CHARS = Math.ceil(MEDIA_FILE_MAX_BYTES / 3) * 4 + 1_000;

/** The files of this device's drafts. */
export interface DraftFiles {
  lacking: typeof filesDraftsLack;
  read: typeof draftFile;
  accept: typeof acceptDraftFile;
}
const localFiles: DraftFiles = { lacking: filesDraftsLack, read: draftFile, accept: acceptDraftFile };

export class AccountFiles {
  private readonly inbox = new PartInbox();
  /** By device, when each file was asked for. */
  private readonly asked = new Map<string, Map<string, number>>();
  private waiting: { peerId: string; hash: string; heardAt: number } | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly mesh: AccountMesh,
    /** The signed-in member; null for guests and signed-out visitors. */
    private readonly member: () => string | null,
    private readonly files: DraftFiles = localFiles,
    private readonly now: () => number = Date.now,
  ) {}

  start(): () => void {
    const off = this.mesh.onMessage(FILES_CHANNEL, (peerId, raw) => { void this.receive(peerId, raw); });
    const timer = setInterval(() => { void this.tick(); }, TICK_MS);
    return () => { off(); clearInterval(timer); };
  }

  tick(): Promise<void> { return this.inTurn(() => this.askNext()); }

  receive(peerId: string, raw: unknown): Promise<void> {
    if (!this.isOwn(peerId)) return Promise.resolve();
    if (this.waiting?.peerId === peerId) this.waiting.heardAt = this.now();
    const msg = this.inbox.take(peerId, raw, MAX_CHARS);
    if (!msg || typeof msg.hash !== 'string') return Promise.resolve();
    const { kind, hash, data } = msg;
    return this.inTurn(async () => {
      const me = this.member();
      if (!me || !this.isOwn(peerId)) return;
      if (kind === 'want') {
        let bytes = sharesFiles() ? await this.files.read(me, hash) : null;
        // Without its bytes the other device asks again later.
        if (bytes && !(await waitToShare(Math.ceil(bytes.length * 4 / 3)))) bytes = null;
        // Asked again: reading took a moment, and the link or the member may be another by now.
        if (this.member() !== me || !this.isOwn(peerId)) return;
        await sendInParts(this.mesh, FILES_CHANNEL, peerId, { kind: 'file', hash, ...(bytes && { data: arrayBufferToBase64(bytes.slice().buffer) }) });
      } else if (kind === 'file' && this.waiting?.peerId === peerId && this.waiting.hash === hash) {
        this.waiting = null;
        if (typeof data === 'string') await this.keep(me, hash, data);
        await this.askNext();
      }
    });
  }

  private async keep(me: string, hash: string, data: string): Promise<void> {
    let bytes: Uint8Array;
    try { bytes = new Uint8Array(base64ToArrayBuffer(data)); } catch { return; }
    await this.files.accept(me, hash, bytes);
  }

  /** Ask for the next missing file, unless one is on its way. */
  private async askNext(): Promise<void> {
    const me = this.member();
    const own = this.mesh.getConnectedPeerIds().filter((peerId) => this.isOwn(peerId));
    for (const peerId of this.asked.keys()) if (!own.includes(peerId)) { this.asked.delete(peerId); this.inbox.forget(peerId); }
    if (this.waiting && own.includes(this.waiting.peerId) && this.now() - this.waiting.heardAt < SILENCE_MS) return;
    this.waiting = null;
    if (!me || own.length === 0) return;
    for (const { hash } of await this.files.lacking(me)) {
      for (const peerId of own) {
        const asked = this.asked.get(peerId) ?? new Map<string, number>();
        if (this.now() - (asked.get(hash) ?? -Infinity) < ASK_AGAIN_MS) continue;
        this.asked.set(peerId, asked.set(hash, this.now()));
        this.waiting = { peerId, hash, heardAt: this.now() };
        if (this.isOwn(peerId) && await sendInParts(this.mesh, FILES_CHANNEL, peerId, { kind: 'want', hash })) return;
        this.waiting = null;
      }
    }
  }

  private isOwn(peerId: string): boolean {
    const me = this.member();
    return !!me && this.mesh.provenUserId(peerId) === me;
  }

  private inTurn(work: () => Promise<void>): Promise<void> {
    const run = this.queue.then(work).catch((err) => { console.warn('[AccountFiles]', err); });
    this.queue = run;
    return run;
  }
}
