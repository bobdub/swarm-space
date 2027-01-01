/**
 * The giving side of the arcade. It runs in every tab, whatever page is open.
 *
 * A game for sale leaves only its author's device, and only to an account that
 * paid for it or used a copy code. A free game comes from anybody who has it.
 */
import { sharesFiles, waitToShare } from '@/lib/p2p/backgroundSharing';
import { getCurrentUser } from '@/lib/auth';
import { PartInbox, sendInParts } from '@/lib/p2p/messageParts';
import { getSite, hydrateSites } from '@/lib/sites/siteStore';
import { hasCopyComing, offerPrice, readCode } from './arcadeSales';
import { getCopy, getOwnGame, redeemCode } from './arcadeStore';
import { ARCADE_CHANNEL, readToHolder, TO_HOLDER_MAX_CHARS, type ArcadeMesh, type ToHolder, type ToPlayer } from './arcadeWire';
import { isForSale, readListing } from './gameListing';

/** What a peer may ask in one go, and how much comes back each second. A whole game costs as much as a minute of small talk. */
const BURST = 60;
const PER_SECOND = 1;
const COST: Record<ToHolder['t'], number> = { ask: 1, offer: 2, get: 15, code: 10 };
const MAX_ALLOWANCES = 5000;
/** Copies on their way out at once, so that a crowd can't fill this device's memory. */
const MAX_SENDING = 4;

type Reply = (message: ToPlayer) => Promise<boolean>;

/** The listing as its author last signed it, from the copy held here. */
async function listingOf(address: string) {
  await hydrateSites();
  const site = await getSite(address);
  return site && readListing(site.content);
}

/** The game to hand to this account, or why not. */
async function copyFor(msg: { game: string; hash: string }, player: string | undefined): Promise<{ html: string } | { why: 'unpaid' | 'unproven' | 'gone' }> {
  const own = await getOwnGame(msg.game, getCurrentUser()?.id);
  const listing = await listingOf(msg.game);
  if (own) {
    // Whoever asks for another version has to find somebody who has that one.
    if (listing && !isForSale(listing) && listing.copy?.hash === own.hash) return msg.hash === own.hash ? { html: own.html } : { why: 'gone' };
    // Taken down or for sale: whoever bought it still gets it.
    if (!player) return { why: 'unproven' };
    return await hasCopyComing(own, player) ? { html: own.html } : { why: 'unpaid' };
  }
  if (!listing || isForSale(listing) || listing.copy?.hash !== msg.hash) return { why: 'gone' };
  const copy = await getCopy(msg.game, undefined);
  return copy?.hash === msg.hash ? { html: copy.html } : { why: 'gone' };
}

/** Attach to a mesh. Returns how to let go. */
export function attachArcadeHost(mesh: ArcadeMesh): () => void {
  const inbox = new PartInbox();
  const allowances = new Map<string, { left: number; at: number }>();
  /** Peers being answered. One thing at a time each. */
  const serving = new Set<string>();
  let sending = 0;
  let peers = new Set(mesh.getPeerIds());

  const allowed = (peerId: string, cost: number): boolean => {
    const now = Date.now();
    const known = allowances.get(peerId);
    const left = known ? Math.min(BURST, known.left + Math.max(0, now - known.at) / 1000 * PER_SECOND) : BURST;
    allowances.delete(peerId);
    allowances.set(peerId, { left: left >= cost ? left - cost : left, at: now });
    if (allowances.size > MAX_ALLOWANCES) allowances.delete(allowances.keys().next().value!);
    return left >= cost;
  };

  const answer = async (peerId: string, msg: ToHolder, reply: Reply): Promise<void> => {
    const { game } = msg;
    const player = mesh.provenUserId(peerId);
    if (msg.t === 'ask') {
      const found = await copyFor(msg, undefined);
      if ('html' in found && sharesFiles()) await reply({ t: 'have', game, hash: msg.hash });
      return;
    }
    if (msg.t === 'code') {
      const own = await getOwnGame(game, getCurrentUser()?.id);
      if (!own) { await reply({ t: 'no', game, why: 'gone' }); return; }
      if (!player) { await reply({ t: 'no', game, why: 'unproven' }); return; }
      const code = readCode(msg.code);
      // The copy itself is asked for next, by the hash this names: the player may know an older listing.
      await reply(code && await redeemCode(game, code, player, Date.now())
        ? { t: 'offer', game, hash: own.hash, priceSwarm: own.priceSwarm, yours: true } : { t: 'no', game, why: 'code' });
      return;
    }
    if (msg.t === 'offer') {
      const own = await getOwnGame(game, getCurrentUser()?.id);
      const listing = await listingOf(game);
      if (!own) { await reply({ t: 'no', game, why: 'gone' }); return; }
      if (!player) { await reply({ t: 'no', game, why: 'unproven' }); return; }
      const yours = await hasCopyComing(own, player);
      // A game that was taken down isn't sold any more, but whoever bought it still gets it.
      const onSale = listing?.copy?.hash === own.hash;
      if (onSale && !yours) await offerPrice(own, player);
      await reply(yours || onSale
        ? { t: 'offer', game, hash: own.hash, priceSwarm: own.priceSwarm, yours } : { t: 'no', game, why: 'gone' });
      return;
    }
    if (sending >= MAX_SENDING) { await reply({ t: 'no', game, why: 'busy' }); return; }
    sending++;
    try {
      const found = await copyFor(msg, player);
      if ('html' in found && !(await waitToShare(found.html.length))) { await reply({ t: 'no', game, why: 'busy' }); return; }
      await reply('html' in found ? { t: 'copy', game, html: found.html } : { t: 'no', game, why: found.why });
    } finally { sending--; }
  };

  const stops = [
    mesh.onMessage(ARCADE_CHANNEL, (peerId, raw) => {
      // Only a direct link proves anything about who is at the other end.
      if (!mesh.getPeerIds().includes(peerId)) return;
      // Answers to a request made here come on the same channel: those are for `CopyLink`.
      const msg = readToHolder(inbox.take(peerId, raw, TO_HOLDER_MAX_CHARS));
      if (!msg) return;
      const reply: Reply = (message) => sendInParts(mesh, ARCADE_CHANNEL, peerId, message);
      if (serving.has(peerId) || !allowed(peerId, COST[msg.t])) { void reply({ t: 'no', game: msg.game, why: 'busy' }); return; }
      serving.add(peerId);
      void answer(peerId, msg, reply)
        .catch((error) => { console.warn('[arcade] a request failed', error); return reply({ t: 'no', game: msg.game, why: 'busy' }); })
        .finally(() => serving.delete(peerId));
    }),
    mesh.onPeersChange(() => {
      const here = new Set(mesh.getPeerIds());
      for (const peerId of peers) if (!here.has(peerId)) inbox.forget(peerId);
      peers = here;
    }),
  ];
  return () => { for (const stop of stops) stop(); };
}
