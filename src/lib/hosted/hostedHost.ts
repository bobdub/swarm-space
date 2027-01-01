/**
 * The author's side of hosted pages. It runs in every tab, whatever page is
 * open, and is the only authority on a game: it sends the view, runs the rules
 * (`rulesRunner.ts`), keeps each player's round and decides what a win pays.
 */
import { getCurrentUser } from '@/lib/auth';
import { sharesFiles, waitToShare } from '@/lib/p2p/backgroundSharing';
import { PartInbox, sendInParts } from '@/lib/p2p/messageParts';
import { loadOrCreateNodeId } from '@/lib/p2p/nodeIdentity';
import { getSite, headOf, hydrateSites } from '@/lib/sites/siteStore';
import { GameRounds, type Outcome } from './gameRounds';
import { hostOf } from './hostedPage';
import { getHosted, subscribeHosted, type HostedRow } from './hostedStore';
import { HOSTED_CHANNEL, readToHost, TO_HOST_MAX_CHARS, type GameResult, type HostedMesh, type ToHost, type ToPlayer } from './hostedWire';
import { award, settleWins, vaultNotice } from './pageVault';
import { RulesRunner, type Rules } from './rulesRunner';

/** Messages a player may send in one go, and how many come back each second. */
const BURST = 20;
const PER_SECOND = 8;
/** Sending a page or starting a round costs more than a move. */
const COST: Record<ToHost['t'], number> = { open: 5, restart: 3, input: 1, ping: 1 };
/** A player's messages waiting their turn. */
const MAX_WAITING = 8;
/** Everybody's together, so that a crowd can't pile up work without end. */
const MAX_WAITING_ALL = 200;
/** A page waits this long for its turn to be sent: the player asks again after three seconds. */
const VIEW_WAIT_MS = 2_500;
const SETTLE_EVERY_MS = 60_000;
const MAX_ALLOWANCES = 5000;

let makeRules: (code: string) => Rules = (code) => new RulesRunner(code);
const games = new Map<string, { stamp: string; rounds: GameRounds }>();
const allowances = new Map<string, { left: number; at: number }>();
const turns = new Map<string, { last: Promise<void>; waiting: number }>();
let waitingAll = 0;

type Reply = (message: ToPlayer) => void;

/** By page, the published version last looked at, and whether it names this device. */
const named = new Map<string, { hash: string; here: boolean }>();

/**
 * The page's row, only while its newest signed version still names this device.
 * The author may have moved the page to another device, taken it down or made
 * it an ordinary one, and not from here.
 */
async function hostedHere(page: string): Promise<HostedRow | undefined> {
  const row = await getHosted(page, getCurrentUser()?.id);
  if (!row) return undefined;
  await hydrateSites();
  const head = headOf(page);
  if (!head || head.removed) return undefined;
  if (named.get(page)?.hash !== head.hash) {
    const site = await getSite(page);
    if (site?.head.hash !== head.hash) return undefined;
    named.set(page, { hash: head.hash, here: hostOf(site.content) === `peer-${loadOrCreateNodeId()}` });
  }
  return named.get(page)?.here ? row : undefined;
}

/** Takes `cost` from a sender's allowance, or says no. */
function allowed(sender: string, cost: number, now = Date.now()): boolean {
  const known = allowances.get(sender);
  const left = known ? Math.min(BURST, known.left + Math.max(0, now - known.at) / 1000 * PER_SECOND) : BURST;
  allowances.delete(sender);
  allowances.set(sender, { left: left >= cost ? left - cost : left, at: now });
  if (allowances.size > MAX_ALLOWANCES) allowances.delete(allowances.keys().next().value!);
  return left >= cost;
}

function gameOf(row: HostedRow): GameRounds {
  const known = games.get(row.address);
  if (known?.stamp === row.stamp) return known.rounds;
  known?.rounds.stop();
  const rounds = new GameRounds(makeRules(row.rules));
  games.set(row.address, { stamp: row.stamp, rounds });
  return rounds;
}

function dropGame(address: string): void {
  games.get(address)?.rounds.stop();
  games.delete(address);
}

const resultOf = ({ show, over, win }: Outcome, paid: GameResult['award'] = null): GameResult => ({ show, over, won: win !== null, award: paid });

/** `away`: the player is on another device, so a page sent there is shared (`backgroundSharing.ts`). */
async function answer(player: string, msg: ToHost, reply: Reply, away: boolean): Promise<void> {
  const { page } = msg;
  const row = await hostedHere(page);
  if (!row) { dropGame(page); reply({ t: 'closed', page }); return; }
  const n = msg.t === 'open' ? 0 : msg.n;
  try {
    if (msg.t === 'open') {
      if (away && msg.stamp !== row.stamp && !(await waitToShare(JSON.stringify(row.view).length, VIEW_WAIT_MS))) {
        reply(sharesFiles() ? { t: 'skipped', page, n, why: 'busy' } : { t: 'closed', page });
        return;
      }
      const game = gameOf(row);
      const vault = await vaultNotice(page);
      reply({ t: 'view', page, stamp: row.stamp, ...(msg.stamp === row.stamp ? {} : { view: row.view }), vault });
      reply({ t: 'result', page, n, result: resultOf(await game.open(player)), vault });
      return;
    }
    // The version this player is on is gone, and its round with it.
    if (games.get(page)?.stamp !== row.stamp) { reply({ t: 'again', page }); return; }
    if (msg.t === 'ping') { reply({ t: 'pong', page, n }); return; }
    const game = gameOf(row);
    if (msg.t === 'restart') {
      reply({ t: 'result', page, n, result: resultOf(await game.restart(player)), vault: await vaultNotice(page) });
      return;
    }
    let input: unknown;
    try { input = JSON.parse(msg.data); } catch { reply({ t: 'skipped', page, n, why: 'invalid' }); return; }
    const outcome = await game.play(player, input);
    if (!outcome) { reply({ t: 'skipped', page, n, why: 'over' }); return; }
    const paid = outcome.win === null ? null : await award(page, player, outcome.win).catch((error) => {
      console.warn('[hosted] a win could not be written down', error);
      return { refused: 'failed' as const };
    });
    reply({ t: 'result', page, n, result: resultOf(outcome, paid), vault: await vaultNotice(page) });
  } catch (error) {
    // Rules that were stopped are started afresh by the next message.
    console.warn(`[hosted] the rules of ${page} failed`, error);
    dropGame(page);
    reply({ t: 'failed', page, n });
  }
}

/** One message of a player's at a time, in the order they came. */
function take(player: string, msg: ToHost, reply: Reply, away = true): void {
  const n = msg.t === 'open' ? 0 : msg.n;
  const queue = turns.get(player) ?? { last: Promise.resolve(), waiting: 0 };
  if (queue.waiting >= MAX_WAITING || waitingAll >= MAX_WAITING_ALL || !allowed(player, COST[msg.t])) {
    reply({ t: 'skipped', page: msg.page, n, why: 'busy' });
    return;
  }
  queue.waiting++;
  waitingAll++;
  queue.last = queue.last
    .then(() => answer(player, msg, reply, away))
    .catch((error) => { console.warn('[hosted] a message failed', error); reply({ t: 'failed', page: msg.page, n }); })
    .finally(() => {
      queue.waiting--;
      waitingAll--;
      if (!queue.waiting && turns.get(player) === queue) turns.delete(player);
    });
  turns.set(player, queue);
}

/** Attach to a mesh. Returns how to let go. */
export function attachHostedHost(mesh: HostedMesh, rules?: (code: string) => Rules): () => void {
  if (rules) makeRules = rules;
  const inbox = new PartInbox();
  let peers = new Set(mesh.getPeerIds());
  const settle = () => void settleWins().catch((error) => console.warn('[hosted] wins could not be sent', error));
  const stops = [
    mesh.onMessage(HOSTED_CHANNEL, (peerId, raw) => {
      // Only a direct link proves anything about who is at the other end.
      if (!mesh.getPeerIds().includes(peerId)) return;
      // Answers to a game played here come on the same channel: those are for `HostedVisit`.
      const msg = readToHost(inbox.take(peerId, raw, TO_HOST_MAX_CHARS));
      if (!msg) return;
      const reply: Reply = (message) => { void sendInParts(mesh, HOSTED_CHANNEL, peerId, message); };
      const player = mesh.provenUserId(peerId);
      if (player) take(player, msg, reply);
      else if (allowed(peerId, COST.open)) reply({ t: 'unproven', page: msg.page });
    }),
    mesh.onPeersChange(() => {
      const here = new Set(mesh.getPeerIds());
      for (const peerId of peers) if (!here.has(peerId)) inbox.forget(peerId);
      peers = here;
    }),
    // A page taken down or changed in another tab: its old rules have no more say.
    subscribeHosted(() => {
      for (const [address, { stamp }] of [...games]) {
        void getHosted(address, getCurrentUser()?.id).then((row) => {
          if (row?.stamp !== stamp && games.get(address)?.stamp === stamp) dropGame(address);
        }, () => { /* read again with the next message */ });
      }
    }),
  ];
  settle();
  const timer = setInterval(settle, SETTLE_EVERY_MS);
  return () => {
    clearInterval(timer);
    for (const stop of stops) stop();
    for (const address of [...games.keys()]) dropGame(address);
    allowances.clear();
  };
}

/** The author's own way to their page: the same messages to the same host, without a link. Their wins pay nothing. */
export function ownMesh(userId: string): HostedMesh {
  const handlers = new Set<(peerId: string, payload: unknown) => void>();
  const inbox = new PartInbox();
  const back: Pick<HostedMesh, 'send'> = {
    send: async (_channel, _peer, payload) => { for (const fn of [...handlers]) fn('here', payload); return true; },
  };
  return {
    send: async (_channel, _peer, payload) => {
      const msg = readToHost(inbox.take('here', payload, TO_HOST_MAX_CHARS));
      if (msg) take(userId, msg, (message) => { void sendInParts(back, HOSTED_CHANNEL, 'here', message); }, false);
      return true;
    },
    onMessage: (_channel, handler) => { handlers.add(handler); return () => { handlers.delete(handler); }; },
    getPeerIds: () => ['here'],
    onPeersChange: () => () => {},
    provenUserId: () => userId,
  };
}
