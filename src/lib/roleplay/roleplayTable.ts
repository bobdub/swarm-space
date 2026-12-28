/**
 * The shared game table: who plays which character, who is Dragon-Master
 * (DM), where each piece stands, and the room's log of rolls and story.
 *
 * There is no server, so every device keeps its own copy and they agree by
 * simple rules:
 * - A player's character and log lines are believed only from that player.
 * - The game state (DM, phase, places) is one record. The higher `term` wins;
 *   a term goes up each time the seat changes hands. Two people taking an
 *   empty seat at once get the same term, and the earlier claim keeps it.
 *   Within a term only the DM changes the record, counting `rev` up.
 * - A changed record is taken only from the DM it names, or from the DM it
 *   replaces. Someone with no record yet takes whatever the room tells them.
 *
 * Players roll in turn (`turns.ts`). A player's d20 roll names a direction,
 * and the DM's device carries it out: over 10, with the boosts chosen for it,
 * the piece steps that way, on 10 the DM chooses, under 10 it stays. The DM
 * has no turn and finds nothing: their own piece goes wherever they set it.
 *
 * Pieces roll for what a new square holds on the DM's device, and the finds go
 * into the same record. A square is unlocked once a game (`opened`): whoever
 * comes to it later finds nothing more there. The game's story is a second list, told by the DM and
 * completed from whoever holds more of it. Saved games are copied to everyone
 * at the table; each player says which ones they hold, and asks for the rest.
 *
 * A Dragon Master's own rewards (`vault`) join the squares' finds. The record
 * only shows them: they are paid by the DM's device alone, which goes by its
 * own ledger (`adventureVault.ts`), never by anything heard here.
 *
 * This keeps honest players in step. It does not stop a modified app.
 */
import { readCharacter, type Character, type Skill } from './character';
import { rollUpTo } from './dice';
import { distance, landingPlace, PIECE_GAP, readPlace, type Place } from './globe';
import { cleanItemName, findCarried, readItems, shownItems, type Item, declareItem, findDeclared, gainItem, isBoost, tallyItem, MAX_DECLARED, readDeclared, type Declared } from './items';
import { isPlayersLine, isQuantity, readLot, type Lot, isTale, MAX_STORY_LENGTH, mergeEntries, readEntry, readText, type LogEntry, type NewEntry, type TaleEntry } from './log';
import {
  gamePostText, HARMFUL_DANGER, healthOf, isHealth, joinTales, keepSave, MAX_PEOPLE, MAX_SAVES, newestPage, readPlaces, readSave, readSaves, readShares, readTale, taleMark, talePages, wantsSave,
  type SavedGame, type Shares,
} from './savedGame';
import { amountOf, isPayable, microsOf, readPool, type Sum, type VaultAsset } from './vaultPool';
import type { TableCard } from './tables';
import { isOpening, openTurns, passTurn, readTurns, settleOrder, tendTurns, type Turns } from './turns';
import { foundAt, isDirection, readFind, readOpened, readSquare, rollSquare, sameSquare, squareOf, stepPlace, stepsFor, withOpened, type Direction, type Find, type Opened, type Square } from './squares';

export type Phase = 'waiting' | 'live' | 'ended';

/** A danger somebody's piece stands in, until it moves to another square. */
export interface Danger {
  level: number;
  square: Square;
  /** The DM has told its scene, or passed it over. */
  told: boolean;
}

/** A swap one player has put to another: `give` for `want`. */
export interface Offer { id: string; to: string; give: Lot; want: Lot }

/** A step waiting for the DM to allow it. */
export interface Ask { roll: string; toward: Direction }

export interface GameState {
  /** Which game is being played; empty until one starts. */
  id: string;
  term: number;
  rev: number;
  /** Mesh peer id of the Dragon-Master. */
  dm: string;
  /** When the DM took the seat. */
  since: number;
  phase: Phase;
  /** When the last game ended, or 0. */
  endedAt: number;
  /** Pieces the DM has moved, by peer id. */
  places: Record<string, Place>;
  /** What each player has found and faced in this game, by peer id. */
  shares: Shares;
  dangers: Record<string, Danger>;
  /** Who rolled a 10 and waits for the DM, by peer id. */
  asks: Record<string, Ask>;
  /** What the DM's vault still holds for this adventure. */
  vault: VaultAsset[];
  /** Whose turn it is; null outside a running game. */
  turns: Turns | null;
  /** Every item the players and the DM have told of. */
  items: Declared[];
  /** Swaps waiting for an answer, by the peer id of whoever offers; one each. */
  offers: Record<string, Offer>;
  /** The squares unlocked in this game, and what was on them. */
  opened: Opened;
}

export interface Player { character: Character; spawn: Place; /** Plays without an account. */ guest?: true; /** What they carry, by their own word. */ items?: Item[] }

export interface TableView {
  players: ReadonlyMap<string, Player>;
  game: GameState | null;
  log: readonly LogEntry[];
  /** This game's whole story, however long the log has grown. */
  tale: readonly TaleEntry[];
  /** Newest first. */
  saves: readonly SavedGame[];
  /** The Dragon-Master left a running game: it is saved, and the table is over. */
  closed: boolean;
}

/** How the table reaches the room, and the clock and chance it uses. */
export interface TablePort {
  broadcast(message: unknown): void;
  sendTo(peerId: string, message: unknown): void;
  now(): number;
  random?(): number;
  /** A whole number from 1 to `sides`. */
  roll?(sides: number): number;
  /** This player has no account. */
  guest?: boolean;
  /** The table has a room of its own, which older versions of the app never look into. */
  ownRoom?: boolean;
  /** DM only: can this player be sent tokens? */
  canPay?(peerId: string): boolean;
  /** DM only: owe this player some of the vault, to be paid at once. False when it can't be noted down. */
  award?(peerId: string, asset: string, micros: number, gift?: boolean): boolean;
}

/** A roll above this steps by itself; this one exactly is the DM's choice. */
const CHOICE_ROLL = 10;
const MAX_LOG = 200;
/** Own lines handed to a newcomer. */
const MAX_LOG_SENT = 40;
/** After winning from the vault a player's next squares hold ordinary finds for this long, so quick rolling can't drain it. */
export const VAULT_REST_MS = 10_000;
/** A dragged piece is sent this often at most. */
const DRAG_SEND_MS = 140;
/** Hidden tabs still speak about once a minute; quieter than this is gone. */
export const PLAYER_GONE_MS = 3 * 60_000;
/** Time for a saved game to arrive before another player is asked for it. */
const ASK_SAVE_AGAIN_MS = 25_000;
/** A roll the DM's device has not answered for this long was lost, and may be made again. */
const ROLL_LOST_MS = 15_000;
/** A Dragon-Master out of the room this long has left; shorter is a reload or a bad connection. */
export const DM_GONE_MS = 20_000;

function readGame(raw: unknown): GameState | null {
  if (!raw || typeof raw !== 'object') return null;
  const g = raw as Record<string, unknown>;
  const dm = readText(g.dm, 200);
  if (!dm || !Number.isSafeInteger(g.term) || !Number.isSafeInteger(g.rev) || !Number.isFinite(g.since)) return null;
  if (g.phase !== 'waiting' && g.phase !== 'live' && g.phase !== 'ended') return null;
  return {
    id: readText(g.id, 260), term: g.term as number, rev: g.rev as number, dm, since: g.since as number, phase: g.phase,
    endedAt: Number.isFinite(g.endedAt) ? g.endedAt as number : 0,
    places: readPlaces(g.places), shares: readShares(g.shares), dangers: readDangers(g.dangers), asks: readAsks(g.asks),
    vault: readPool(g.vault), turns: readTurns(g.turns), items: readDeclared(g.items), offers: readOffers(g.offers), opened: readOpened(g.opened),
  };
}

function readDangers(raw: unknown): Record<string, Danger> {
  return Object.fromEntries(Object.entries(raw && typeof raw === 'object' ? raw : {}).slice(0, MAX_PEOPLE).flatMap(([id, value]) => {
    const d = (value ?? {}) as Record<string, unknown>;
    const level = readFind('danger', d.level)?.amount;
    const square = readSquare(d.square);
    return level && square ? [[id, { level, square, told: d.told === true }]] : [];
  }));
}

function readOffers(raw: unknown): Record<string, Offer> {
  return Object.fromEntries(Object.entries(raw && typeof raw === 'object' ? raw : {}).slice(0, MAX_PEOPLE).flatMap(([from, value]) => {
    const o = (value ?? {}) as Record<string, unknown>;
    const [id, to, give, want] = [readText(o.id, 60), readText(o.to, 200), readLot(o.give), readLot(o.want)];
    return id && to && give && want ? [[from, { id, to, give, want }]] : [];
  }));
}

function readAsks(raw: unknown): Record<string, Ask> {
  return Object.fromEntries(Object.entries(raw && typeof raw === 'object' ? raw : {}).slice(0, MAX_PEOPLE).flatMap(([id, value]) => {
    const a = (value ?? {}) as Record<string, unknown>;
    const roll = readText(a.roll, 260);
    return roll && isDirection(a.toward) ? [[id, { roll, toward: a.toward }]] : [];
  }));
}

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> => {
  const { [key]: _gone, ...others } = record;
  return others;
};

function isNewer(next: GameState, held: GameState): boolean {
  if (next.term !== held.term) return next.term > held.term;
  if (next.dm !== held.dm) return next.since !== held.since ? next.since < held.since : next.dm < held.dm;
  return next.rev > held.rev;
}

export class RoleplayTable {
  private view: TableView;
  private readonly heardAt = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private lastDragSent = -Infinity;
  private seq = 0;
  /** The square a piece stood on when the DM picked it up. */
  private readonly liftedFrom = new Map<string, Square>();
  /** Saved games asked for, and when. */
  private readonly asked = new Map<string, { from: string; at: number }>();
  /** When each player last won from the vault. */
  private readonly wonAt = new Map<string, number>();
  /** DM: what players sent each other, so that a message heard twice moves it once. */
  private readonly handed = new Set<string>();
  /** Since when a running game's Dragon-Master has been out of the room. */
  private dmGoneAt: number | null = null;
  private dmName = '';
  /** An item on its way to another player, until the DM's device has moved it. */
  private sending: { id: string; at: number } | null = null;
  /** The turn this player last rolled in, until the DM's device has answered. */
  private rolled: { turn: string; at: number } | null = null;
  /** We sat down on entering, and wait to hear whether the room has a game already. Until then only we know of it. */
  private early = false;

  constructor(
    readonly selfId: string,
    character: Character,
    private readonly port: TablePort,
    savedLog: unknown = null,
    savedGames: unknown = null,
  ) {
    const own = Array.isArray(savedLog)
      ? savedLog.map((e) => readEntry(e, selfId, port.now())).filter((e): e is LogEntry => !!e) : [];
    this.view = {
      players: new Map([[selfId, { character, spawn: landingPlace([], port.random), ...(port.guest ? { guest: true as const } : {}) }]]),
      game: null,
      log: own.slice(-MAX_LOG),
      tale: [],
      saves: readSaves(savedGames, port.now()),
      closed: false,
    };
  }

  getView = (): TableView => this.view;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private set(change: Partial<TableView>): void {
    this.view = { ...this.view, ...change };
    this.listeners.forEach((l) => l());
  }

  /** The DM, while they are in the room; an absent one leaves the seat free. */
  dm(): string | null {
    const dm = this.view.game?.dm;
    return dm && this.view.players.has(dm) ? dm : null;
  }

  isDm(): boolean { return this.view.game?.dm === this.selfId; }

  ownLog(): LogEntry[] { return this.view.log.filter((e) => e.from === this.selfId); }

  // ── Talking to the room ──────────────────────────────────────────────

  private me(extra: Record<string, unknown> = {}) {
    const { players, game, tale, saves } = this.view;
    return {
      t: 'me', player: players.get(this.selfId), game: this.early ? null : game, tale: [tale.length, taleMark(tale)],
      saves: saves.map((s) => [s.id, s.at, s.tale.length]), ...extra,
    };
  }

  /** What this table tells someone choosing a game, if it is ours to say: the Dragon-Master's, or with none here, the player first by id. */
  private card(): TableCard | null {
    const { players, game } = this.view;
    if (this.early) return null;
    const dm = game ? players.get(game.dm) : undefined;
    if (dm ? !this.isDm() : [...players.keys()].sort()[0] !== this.selfId) return null;
    return { t: 'table', dm: dm?.character.name ?? null, host: players.get(this.selfId)!.character.name, phase: game?.phase ?? null, players: players.size };
  }

  /** Say who we are. `fresh` asks everyone to answer with what they hold. */
  announce(fresh = false): void {
    this.port.broadcast(this.me({ fresh: fresh || this.view.players.size === 1 }));
  }

  /** Introduce ourselves to someone the call found before the game did. */
  greet(peerId: string): void {
    if (peerId !== this.selfId && !this.view.players.has(peerId)) this.port.sendTo(peerId, this.me({ fresh: true }));
  }

  /** Run every few seconds: repeats our record, and forgets players gone quiet. */
  beat(): void {
    const now = this.port.now();
    for (const [peerId, at] of this.heardAt) if (now - at > PLAYER_GONE_MS) this.remove(peerId);
    this.watchDm();
    if (this.rolled && now - this.rolled.at > ROLL_LOST_MS) { this.rolled = null; this.set({}); }
    if (this.sending && now - this.sending.at > ROLL_LOST_MS) { this.sending = null; this.set({}); }
    this.tend();
    this.announce();
  }

  remove(peerId: string): void {
    this.heardAt.delete(peerId);
    if (peerId === this.selfId || !this.view.players.has(peerId)) return;
    const players = new Map(this.view.players);
    players.delete(peerId);
    this.set({ players });
    this.watchDm();
    this.tend();
  }

  receive(from: string, raw: unknown): void {
    if (from === this.selfId || !raw || typeof raw !== 'object') return;
    const message = raw as Record<string, unknown>;
    if (this.view.players.has(from)) this.heardAt.set(from, this.port.now());
    if (message.t === 'peek') {
      // Someone choosing a game. Older versions of the app know the first table by its Dragon-Master's record.
      if (this.isDm() && !this.early && !this.port.ownRoom) this.port.sendTo(from, this.me());
      const card = this.card();
      if (card) this.port.sendTo(from, card);
    }
    // Somebody looks on through a stream: they get our record and lines, and no seat.
    else if (message.t === 'watch') this.port.sendTo(from, this.me({ log: newestPage(this.ownLog().slice(-MAX_LOG_SENT)) }));
    else if (message.t === 'me') this.receiveMe(from, message);
    else if (message.t === 'game') this.receiveGame(from, message.game);
    else if (message.t === 'log') {
      const entry = readEntry(message.entry, from, this.port.now());
      // Rolls and new items are anyone's; only the DM starts, ends and tells the story.
      if (!entry || (!isPlayersLine(entry) && this.view.game && !this.early && this.view.game.dm !== from)) return;
      const heard = this.view.log.some((e) => e.id === entry.id);
      this.addToLog([entry]);
      // Only a roll arriving now moves a piece, never one repeated from someone's history.
      if (!heard && entry.kind === 'roll' && this.isDm()) this.follow(from, entry);
      if (!heard && entry.kind === 'opening') this.takeOpening(from, entry.value);
      if (entry.kind === 'item') this.gatherItems();
      if (isTale(entry) && this.view.game?.dm === from) this.addToTale([entry]);
    } else if (message.t === 'tale') this.receiveTale(from, message);
    else if (message.t === 'want') this.sendSave(this.view.saves.find((s) => s.id === message.id), from);
    else if (message.t === 'save') this.receiveSave(from, message.save);
    else if (message.t === 'bye') { if (from === this.view.game?.dm && message.game === this.view.game.id) this.closeFor(false); }
    else if (message.t === 'send') this.handOver(from, message);
    else if (message.t === 'offer') this.takeOffer(from, message);
    else if (message.t === 'answer') this.settleOffer(from, message);
  }

  /** The story comes from the DM, or back to a DM who reloaded, from anyone who heard it. */
  private receiveTale(from: string, message: Record<string, unknown>): void {
    const { game } = this.view;
    if (!game?.id || message.id !== game.id || (game.dm !== from && !this.isDm())) return;
    this.addToTale(readTale(message.tale, this.port.now()));
  }

  private addToTale(more: readonly TaleEntry[]): void {
    const tale = joinTales(this.view.tale, more);
    if (tale !== this.view.tale) this.set({ tale });
    this.addToLog(more);
  }

  /** Give someone the lines of this game's story they lack. */
  private shareTale(from: string, message: Record<string, unknown>): void {
    const { game, tale } = this.view;
    if (!game?.id || (message.game as GameState | null)?.id !== game.id || !Array.isArray(message.tale)) return;
    // Equal counts can hide different lines once a long story drops its oldest.
    const [lines, mark] = message.tale;
    if (typeof lines !== 'number' || tale.length < lines || mark === taleMark(tale) || (!this.isDm() && game.dm !== from)) return;
    for (const page of talePages(tale)) this.port.sendTo(from, { t: 'tale', id: game.id, tale: page });
  }

  /** Ask for the saved games this player holds and we do not. */
  private askForSaves(from: string, raw: unknown): void {
    if (!Array.isArray(raw)) return;
    const now = this.port.now();
    for (const line of raw.slice(0, MAX_SAVES)) {
      const [id, at, lines] = Array.isArray(line) ? line : [];
      if (typeof id !== 'string' || typeof at !== 'number' || typeof lines !== 'number') continue;
      const asked = this.asked.get(id);
      if ((asked && now - asked.at < ASK_SAVE_AGAIN_MS) || !wantsSave(this.view.saves, id, at, lines)) continue;
      this.asked.set(id, { from, at: now });
      this.port.sendTo(from, { t: 'want', id });
    }
  }

  private receiveSave(from: string, raw: unknown): void {
    const save = readSave(raw, this.port.now());
    if (!save || (from !== this.view.game?.dm && this.asked.get(save.id)?.from !== from)) return;
    this.keepSave(save);
  }

  /** The saves as they are once storage was looked at again. */
  takeSaves(saves: readonly SavedGame[]): void {
    if (saves !== this.view.saves) this.set({ saves });
  }

  private keepSave(save: SavedGame): void {
    const saves = keepSave(this.view.saves, save);
    if (saves !== this.view.saves) this.set({ saves });
  }

  private sendSave(save: SavedGame | undefined, to?: string): void {
    if (!save) return;
    for (const tale of talePages(save.tale)) {
      const message = { t: 'save', save: { ...save, tale } };
      if (to) this.port.sendTo(to, message);
      else this.port.broadcast(message);
    }
  }

  private receiveMe(from: string, message: Record<string, unknown>): void {
    const raw = message.player as { character?: unknown; spawn?: unknown; guest?: unknown; items?: unknown } | undefined;
    const character = readCharacter(raw?.character);
    const spawn = readPlace(raw?.spawn);
    const known = this.view.players.has(from);
    if (!character || !spawn || (!known && this.view.players.size >= MAX_PEOPLE)) return;
    this.heardAt.set(from, this.port.now());
    const held = this.view.players.get(from);
    const items = shownItems(readItems(raw?.items));
    const player: Player = { character, spawn, ...(raw?.guest === true ? { guest: true } : {}), ...(items.length ? { items } : {}) };
    if (JSON.stringify(held) !== JSON.stringify(player)) {
      this.set({ players: new Map(this.view.players).set(from, player) });
    }
    this.receiveGame(from, message.game);
    if (Array.isArray(message.log)) {
      const now = this.port.now();
      this.addToLog(message.log.slice(-MAX_LOG_SENT).map((e) => readEntry(e, from, now)).filter((e): e is LogEntry => !!e));
    }
    this.gatherItems();
    this.makeRoom(from, !known);
    this.tend();
    if (!known || message.fresh === true) {
      this.port.sendTo(from, this.me({ log: newestPage(this.ownLog().slice(-MAX_LOG_SENT)) }));
    }
    this.shareTale(from, message);
    this.askForSaves(from, message.saves);
  }

  /**
   * Two newcomers may land on one spot; the one with the higher id steps
   * aside. Never from a piece the DM set down next to us later on.
   */
  private makeRoom(other: string, firstMeeting: boolean): void {
    const { players, game } = this.view;
    const mine = players.get(this.selfId)!;
    if (game?.places[this.selfId] || other > this.selfId || (game?.places[other] && !firstMeeting)) return;
    if (distance(this.placeOf(other)!, mine.spawn) >= PIECE_GAP) return;
    const taken = [...players.keys()].filter((id) => id !== this.selfId).map((id) => this.placeOf(id)!);
    this.set({ players: new Map(players).set(this.selfId, { ...mine, spawn: landingPlace(taken, this.port.random) }) });
    this.announce();
  }

  private receiveGame(from: string, raw: unknown): void {
    const next = readGame(raw);
    // A seat taken before the room could answer gives way to whatever game it has.
    const held = this.early ? null : this.view.game;
    if (!next || (held && !isNewer(next, held))) return;
    // A DM who reloaded may have sat down again before hearing of their own game.
    const returning = !!held && held.dm === this.selfId && next.dm === this.selfId && !held.id && next.term > held.term;
    if (held && !returning && from !== next.dm && from !== held.dm) return;
    this.early = false;
    // Lines told before the first game belong to it; those of a finished one do not follow into the next.
    this.set({ game: next, ...(held?.id && held.id !== next.id ? { tale: [] } : {}) });
    this.watchDm();
    if (this.sending && JSON.stringify(held?.shares[this.selfId]?.sent) !== JSON.stringify(next.shares[this.selfId]?.sent)) this.sending = null;
    this.tend();
  }

  private addToLog(entries: readonly LogEntry[]): void {
    const log = mergeEntries(this.view.log, entries);
    if (log !== this.view.log) this.set({ log: log.slice(-MAX_LOG) });
  }

  private write(entry: NewEntry): LogEntry {
    const at = this.port.now();
    this.seq += 1;
    const full: LogEntry = {
      ...entry,
      id: `${this.selfId}:${at.toString(36)}:${this.seq.toString(36)}`,
      from: this.selfId,
      name: this.view.players.get(this.selfId)!.character.name,
      at,
    };
    this.addToLog([full]);
    if (isTale(full)) this.addToTale([full]);
    this.port.broadcast({ t: 'log', entry: full });
    return full;
  }

  // ── Playing ──────────────────────────────────────────────────────────

  placeOf(peerId: string): Place | null {
    return this.view.game?.places[peerId] ?? this.view.players.get(peerId)?.spawn ?? null;
  }

  /** Everyone in the room who takes turns. */
  private takers(): string[] { return [...this.view.players.keys()].filter((id) => id !== this.view.game?.dm); }

  private turnMark(): string { return `${this.view.game?.id}:${this.view.game?.turns?.n}`; }

  /** May this player roll now? Outside a running game a roll moves nothing, and is always free. */
  mayRoll(): boolean {
    const { game } = this.view;
    if (game?.phase !== 'live' || !this.dm() || !game.turns) return true;
    return game.turns.at === this.selfId && !isOpening(game.turns) && this.rolled?.turn !== this.turnMark();
  }

  /** Is this player's opening roll still to be made? */
  mayOpen(): boolean {
    const { game } = this.view;
    return game?.phase === 'live' && !!this.dm() && !this.isDm() && !!game.turns && isOpening(game.turns)
      && !(this.selfId in game.turns.rolls) && this.rolled?.turn !== this.turnMark();
  }

  /** Roll for a place in the turn order. */
  open(value: number): void {
    if (!this.mayOpen()) return;
    this.rolled = { turn: this.turnMark(), at: this.port.now() };
    this.write({ kind: 'opening', value });
  }

  private takeOpening(peerId: string, value: number): void {
    const { game, players } = this.view;
    if (!this.isDm() || game?.phase !== 'live' || !game.turns || !isOpening(game.turns) || !players.has(peerId) || peerId in game.turns.rolls) return;
    this.takeTurns({ ...game.turns, rolls: { ...game.turns.rolls, [peerId]: value } });
  }

  /** DM: keep the turns in step with who is in the room. */
  private tend(): void {
    const { game } = this.view;
    if (!this.isDm() || game?.phase !== 'live') return;
    this.takeTurns(game.turns ?? openTurns(null));
    // A swap needs both of its players in the room.
    const here = (id: string) => id !== this.selfId && this.view.players.has(id);
    const offers = Object.entries(this.view.game!.offers).filter(([from, o]) => here(from) && here(o.to));
    if (offers.length !== Object.keys(game.offers).length) this.change({ offers: Object.fromEntries(offers) });
  }

  private takeTurns(next: Turns, settle = false): void {
    const { turns } = this.view.game!;
    const present = this.takers();
    const tended = settle ? settleOrder(next, present) : tendTurns(next, present, this.selfId);
    if (tended === turns) return;
    this.change({ turns: tended });
    if (!isOpening(next) || isOpening(tended)) return;
    this.write({
      kind: 'order',
      order: tended.order.flatMap((id) => {
        const who = this.view.players.get(id)?.character.name;
        return who && next.rolls[id] ? [{ who, value: next.rolls[id] }] : [];
      }),
    });
  }

  /** The turn goes on once this player's roll is dealt with. */
  private pass(peerId: string): void {
    const turns = this.view.game?.turns;
    if (turns && !isOpening(turns) && turns.at === peerId) this.change({ turns: passTurn(turns, this.takers()) });
  }

  /** DM: go on without whoever everyone is waiting for. */
  skipTurn(): void {
    const { game } = this.view;
    const turns = game?.turns;
    if (!turns || !this.isDm()) return;
    if (isOpening(turns)) {
      if (Object.keys(turns.rolls).length) this.takeTurns(turns, true);
      return;
    }
    if (game.asks[turns.at]) this.change({ asks: without(game.asks, turns.at) });
    this.pass(turns.at);
  }

  /** Tell the room a d20 roll; the DM's device moves the piece by it. The boosts are this player's to choose, one ability and one item. */
  roll(value: number, toward: Direction, use: { skill?: Skill; item?: string } = {}): void {
    if (!this.isDm() && !this.mayRoll()) return;
    const { game, players } = this.view;
    if (game?.turns) this.rolled = { turn: this.turnMark(), at: this.port.now() };
    const plus = use.skill ? players.get(this.selfId)!.character.skills[use.skill] : 0;
    const item = use.item ? findDeclared(game?.items ?? [], use.item) : undefined;
    this.write({
      kind: 'roll', sides: 20, value, toward,
      ...(use.skill && plus ? { ability: { skill: use.skill, plus } } : {}),
      ...(item?.boost ? { item: { name: item.name, plus: item.boost } } : {}),
    });
  }

  /** What a roll comes to by the DM's own records, whatever the player's line says. */
  private totalFor(peerId: string, roll: Extract<LogEntry, { kind: 'roll' }>): number {
    const { game, players } = this.view;
    const ability = roll.ability ? players.get(peerId)!.character.skills[roll.ability.skill] : 0;
    return roll.value + ability + (roll.item ? findDeclared(game!.items, roll.item.name)?.boost ?? 0 : 0);
  }

  private follow(peerId: string, roll: Extract<LogEntry, { kind: 'roll' }>): void {
    const { game, players } = this.view;
    // A piece in the DM's hand stays there.
    if (game?.phase !== 'live' || peerId === game.dm || !players.has(peerId) || roll.sides !== 20 || !roll.toward || this.liftedFrom.has(peerId)) return;
    if (game.turns && game.turns.at !== peerId) return;
    const next = stepPlace(this.placeOf(peerId)!, roll.toward);
    const total = this.totalFor(peerId, roll);
    const asks = without(game.asks, peerId);
    if (next && total === CHOICE_ROLL) {
      this.change({ asks: { ...asks, [peerId]: { roll: roll.id, toward: roll.toward } } });
      return;
    }
    if (next && total > CHOICE_ROLL) this.step(peerId, this.ahead(next, roll.toward, stepsFor(total) - 1), asks);
    else if (game.asks[peerId]) this.change({ asks });
    this.pass(peerId);
  }

  /** Where a piece comes to rest `more` squares on, or at the last square that way. */
  private ahead(place: Place, toward: Direction, more: number): Place {
    const next = more > 0 ? stepPlace(place, toward) : null;
    return next ? this.ahead(next, toward, more - 1) : place;
  }

  /** The DM's answer to a 10: the piece steps the way it asked, or stays. */
  rule(peerId: string, moves: boolean): void {
    const { game, players } = this.view;
    const ask = game?.asks[peerId];
    const who = players.get(peerId)?.character.name;
    if (!ask || !who || !this.isDm()) return;
    const next = moves ? stepPlace(this.placeOf(peerId)!, ask.toward) : null;
    const asks = without(game.asks, peerId);
    this.write({ kind: 'ruling', who, moved: !!next });
    if (next) this.step(peerId, next, asks);
    else this.change({ asks });
    this.pass(peerId);
  }

  /** Take the DM's seat while nobody in the room holds it. A running game waits for its own DM, and closes without them. */
  claimDm(): boolean {
    const { game } = this.view;
    if (this.dm() || (game?.phase === 'live' && game.dm !== this.selfId)) return false;
    this.seat(this.selfId);
    return true;
  }

  /**
   * Sit down on entering as a Dragon Master. `heard` is false while the room
   * may still be about to say who sits there. The seat is ours at once all the
   * same, but nobody is told before the room has had its time: telling them
   * would set aside a game this player was running before a reload.
   */
  takeSeat(heard: boolean): void {
    const { game } = this.view;
    if (!heard) { if (!game) this.seat(this.selfId, true); } else if (this.early && game) this.settle();
    else this.claimDm();
  }

  /** The seat taken on entering is ours for good: tell the room. */
  private settle(): void {
    if (!this.early) return;
    this.early = false;
    this.setGame(this.view.game!);
  }

  handDmTo(peerId: string): void {
    if (this.isDm() && peerId !== this.selfId && this.view.players.has(peerId)) this.seat(peerId);
  }

  private seat(dm: string, early = false): void {
    const held = this.view.game;
    this.early = early;
    this.liftedFrom.clear();
    this.setGame({
      id: '', phase: 'waiting', endedAt: 0, places: {}, shares: {}, dangers: {}, asks: {}, turns: null, items: [], opened: '', ...held, vault: [], offers: {},
      // Whoever leads has no danger to stand in and nothing to ask.
      ...(held ? { dangers: without(held.dangers, dm), asks: without(held.asks, dm) } : {}),
      term: (held?.term ?? 0) + 1, rev: 0, dm, since: this.port.now(),
    });
    this.gatherItems();
    this.tend();
  }

  private setGame(game: GameState, send = true): void {
    this.set({ game });
    if (send && !this.early) this.port.broadcast({ t: 'game', game });
  }

  private change(part: Partial<Omit<GameState, 'term' | 'rev' | 'dm' | 'since'>>, send = true): void {
    const held = this.view.game;
    if (held && this.isDm()) this.setGame({ ...held, ...part, rev: held.rev + 1 }, send);
  }

  /** Show the room what the DM's vault holds. */
  setVault(vault: VaultAsset[]): void {
    const held = this.view.game;
    if (held && this.isDm() && JSON.stringify(held.vault) !== JSON.stringify(vault)) this.change({ vault });
  }

  /** The summary once the vault is closed: what was won in this game, and what the DM took back. */
  closeVault(back: Sum[]): void {
    const won = Object.values(this.view.game?.shares ?? {}).flatMap(({ name, won }) =>
      Object.values(won ?? {}).map((w) => ({ who: name, amount: amountOf(w.micros), ticker: w.ticker })));
    if (this.isDm() && (won.length || back.length)) this.write({ kind: 'vault', won, back });
  }

  start(): void {
    const held = this.view.game;
    if (!held || !this.isDm() || held.phase === 'live') return;
    this.settle();
    // An opening told since the last game ended belongs to the new one.
    if (held.phase === 'ended') this.set({ tale: this.view.tale.filter((e) => e.at > held.endedAt) });
    this.change({ id: `${this.selfId}:${this.port.now().toString(36)}`, phase: 'live', shares: {}, dangers: {}, asks: {}, offers: {}, opened: '', turns: openTurns(held.turns) });
    this.write({ kind: 'start' });
  }

  /** Ends the game for everyone. Returns the post it leaves behind, or null when there was no game to end. */
  end(): string | null {
    const { game, tale, saves } = this.view;
    if (!this.isDm() || game?.phase !== 'live') return null;
    const post = gamePostText(this.ownName(), tale, this.everyone());
    this.change({ phase: 'ended', endedAt: this.port.now(), dangers: {}, asks: {}, offers: {}, turns: null, items: [] });
    this.write({ kind: 'end' });
    // A finished game cannot be continued: its save is replaced by a note saying so.
    if (saves.some((s) => s.id === game.id)) {
      this.publishSave({ id: game.id, at: this.saveTime(game.id), dm: this.ownName(), over: true, places: {}, shares: {}, tale: [] });
    }
    return post;
  }

  /** Keep the game for another round, in every player's browser. */
  save(): boolean {
    const { game, tale } = this.view;
    if (!this.isDm() || game?.phase !== 'live' || !game.id) return false;
    // Pieces nobody has moved yet are kept where they stand, too.
    const standing = Object.fromEntries([...this.view.players.keys()].map((id) => [id, this.placeOf(id)!]));
    this.publishSave({
      id: game.id, at: this.saveTime(game.id), dm: this.ownName(), over: false,
      places: { ...game.places, ...standing }, shares: this.everyone(), tale, ...(game.items.length ? { items: game.items } : {}), ...(game.opened ? { opened: game.opened } : {}),
    });
    this.write({ kind: 'save' });
    return true;
  }

  /** Continue a saved game: its story, its finds, and the pieces where they stood. */
  resume(id: string): boolean {
    const { game } = this.view;
    const save = this.view.saves.find((s) => s.id === id && !s.over);
    if (!save || !this.isDm() || !game || game.phase === 'live') return false;
    this.settle();
    this.liftedFrom.clear();
    if (game.phase === 'ended') this.set({ tale: [] });
    this.change({
      id, phase: 'live', places: { ...game.places, ...save.places }, shares: save.shares, dangers: {}, asks: {}, offers: {}, opened: save.opened ?? '',
      turns: openTurns(game.turns), items: game.items.reduce((list, d) => declareItem(list, d.name, d.boost), save.items ?? []),
    });
    this.addToTale(save.tale);
    for (const tale of talePages(save.tale)) this.port.broadcast({ t: 'tale', id, tale });
    this.write({ kind: 'resume' });
    return true;
  }

  /** Tell the table that the save just made is sealed in a coin. */
  sealed(): void {
    if (this.isDm() && this.view.game?.phase === 'live') this.write({ kind: 'sealed' });
  }

  /** A save found in one of this member's coins. */
  addSave(raw: unknown): void {
    const save = readSave(raw, this.port.now());
    if (save) this.keepSave(save);
  }

  /** DM, on leaving a running game: save it for everyone and close the table. */
  closeTable(): boolean {
    if (this.view.closed || !this.save()) return false;
    this.set({ closed: true });
    this.write({ kind: 'left' });
    this.port.broadcast({ t: 'bye', game: this.view.game!.id });
    return true;
  }

  /** A running game whose Dragon-Master is gone for good is saved by every player left, and over. */
  private watchDm(): void {
    const { game, players } = this.view;
    const name = game && players.get(game.dm)?.character.name;
    if (name) this.dmName = name;
    if (game?.phase !== 'live' || !game.id || this.isDm() || players.has(game.dm) || this.view.closed) { this.dmGoneAt = null; return; }
    const now = this.port.now();
    this.dmGoneAt ??= now;
    if (now - this.dmGoneAt >= DM_GONE_MS) this.closeFor(true);
  }

  /** The table is over for this player. `keep`: the Dragon-Master could not save, so this player does, as far as they heard the game. */
  private closeFor(keep: boolean): void {
    const { game, tale, players, closed } = this.view;
    if (closed || !game || this.isDm()) return;
    if (keep) {
      const standing = Object.fromEntries([...players.keys()].map((id) => [id, this.placeOf(id)!]));
      this.keepSave({
        id: game.id, at: this.saveTime(game.id), dm: this.dmName || 'Dragon-Master', over: false,
        places: { ...game.places, ...standing }, shares: this.everyone(game.dm), tale, ...(game.items.length ? { items: game.items } : {}), ...(game.opened ? { opened: game.opened } : {}),
      });
    }
    this.set({ closed: true });
  }

  private publishSave(save: SavedGame): void {
    this.keepSave(save);
    this.sendSave(save);
  }

  /** Later than the copy it replaces, even when that came from a clock ahead of ours. */
  private saveTime(id: string): number {
    return Math.max(this.port.now(), (this.view.saves.find((s) => s.id === id)?.at ?? 0) + 1);
  }

  private ownName(): string { return this.view.players.get(this.selfId)!.character.name; }

  /** Everyone's share, with those who found nothing yet. The DM is listed only for finds of their own. */
  private everyone(dm = this.selfId): Shares {
    const shares = { ...this.view.game?.shares };
    for (const [id, p] of this.view.players) {
      if (id !== dm) shares[id] ??= { name: p.character.name, found: {}, dangers: 0 };
    }
    return shares;
  }

  /** Show the table what this player carries. */
  carry(all: readonly Item[]): void {
    const { [this.selfId]: mine } = Object.fromEntries(this.view.players);
    const items = shownItems(all);
    if (JSON.stringify(mine.items ?? []) === JSON.stringify(items)) return;
    const { items: _held, ...rest } = mine;
    this.set({ players: new Map(this.view.players).set(this.selfId, items.length ? { ...rest, items } : rest) });
    this.announce();
  }

  /** DM: set a player's health. */
  setHealth(peerId: string, health: number): void {
    const { game, players } = this.view;
    const who = players.get(peerId)?.character.name ?? game?.shares[peerId]?.name;
    const had = healthOf(game?.shares[peerId]);
    if (!this.isDm() || game?.phase !== 'live' || peerId === this.selfId || !who || !isHealth(health) || health === had) return;
    const { [peerId]: share = { name: who, found: {}, dangers: 0 }, ...rest } = game.shares;
    this.change({ shares: { ...Object.fromEntries(Object.entries(rest).slice(-(MAX_PEOPLE - 1))), [peerId]: { ...share, health } } });
    this.write({ kind: 'health', to: peerId, who, health, by: health - had });
  }

  // ── Items ────────────────────────────────────────────────────────────

  /** Tell everyone about an item. Only the DM gives it a boost. */
  declare(rawName: string, boost = 0): void {
    const [item] = declareItem([], rawName, boost);
    if (!item || !isBoost(boost)) return;
    const { game } = this.view;
    if (!this.isDm()) { this.write({ kind: 'item', item: item.name }); return; }
    const items = declareItem(game!.items, item.name, boost);
    if (items === game!.items) return;
    const known = !!findDeclared(game!.items, item.name);
    this.change({ items });
    this.write(known ? { kind: 'boost', item: item.name, boost } : { kind: 'item', item: item.name, ...(boost ? { boost } : {}) });
  }

  /** DM: put what players told of since the last game on the list of items. */
  private gatherItems(): void {
    const { game, log } = this.view;
    if (!game || !this.isDm()) return;
    const items = log.reduce((list, e) => (e.kind === 'item' && e.at > game.endedAt ? declareItem(list, e.item) : list), game.items);
    if (items !== game.items) this.change({ items });
  }

  /** DM: give a player some of an item on the list. */
  reward(peerId: string, name: string, quantity = 1): boolean {
    const { game, players } = this.view;
    const item = findDeclared(game?.items ?? [], name);
    const who = players.get(peerId)?.character.name;
    if (!this.isDm() || game?.phase !== 'live' || peerId === this.selfId || !item || !who || !isQuantity(quantity)) return false;
    const shares = this.withItem(game.shares, peerId, 'given', item.name, quantity);
    if (!shares) return false;
    this.change({ shares });
    this.write({ kind: 'reward', to: peerId, who, item: item.name, quantity });
    return true;
  }

  /** DM: can this player be sent some of the vault, and if not, why? */
  walletOf(peerId: string): 'ready' | 'guest' | 'unknown' {
    if (this.view.players.get(peerId)?.guest) return 'guest';
    return this.port.canPay?.(peerId) ? 'ready' : 'unknown';
  }

  /** DM: give a player some of the vault, for their own wallet. False when nothing was promised. */
  gift(peerId: string, asset: string, micros: number): boolean {
    const { game, players } = this.view;
    const who = players.get(peerId)?.character.name;
    const held = game?.vault.find((a) => a.id === asset);
    if (!this.isDm() || game?.phase !== 'live' || peerId === this.selfId || !who || !held || !isPayable(held, micros)) return false;
    if (this.walletOf(peerId) !== 'ready' || !this.port.award?.(peerId, asset, micros, true)) return false;
    // Paying may have shown the room a new vault already.
    this.change(this.paidFrom(peerId, held, micros));
    this.write({ kind: 'gift', to: peerId, who, amount: amountOf(micros), ticker: held.ticker });
    return true;
  }

  /** The record once this much of the vault as it was is the player's. */
  private paidFrom(peerId: string, { id, ticker, left }: Pick<VaultAsset, 'id' | 'ticker' | 'left'>, micros: number): Pick<GameState, 'shares' | 'vault'> {
    const { shares, vault } = this.view.game!;
    const name = this.view.players.get(peerId)!.character.name;
    const { [peerId]: share = { name, found: {}, dangers: 0 }, ...rest } = shares;
    const won = { ...share.won, [id]: { ticker, micros: (share.won?.[id]?.micros ?? 0) + micros } };
    return {
      shares: { ...Object.fromEntries(Object.entries(rest).slice(-(MAX_PEOPLE - 1))), [peerId]: { ...share, name, won } },
      vault: vault.map((a) => (a.id === id ? { ...a, left: left - micros } : a)),
    };
  }

  /** The shares with more of an item given to, or sent by, this player; null when their list is full or the count can go no higher. */
  private withItem(shares: Shares, peerId: string, side: 'given' | 'sent', item: string, quantity: number): Shares | null {
    const name = this.view.players.get(peerId)!.character.name;
    const { [peerId]: share = { name, found: {}, dangers: 0 }, ...rest } = shares;
    // A total that stopped counting would let an item be handed on and kept.
    const list = tallyItem(share[side] ?? [], item, quantity);
    if (!list || list.length > MAX_DECLARED) return null;
    return { ...Object.fromEntries(Object.entries(rest).slice(-(MAX_PEOPLE - 1))), [peerId]: { ...share, name, [side]: list } };
  }

  /** Does this player carry that much of the item, by their own last word? */
  private carries(peerId: string, lot: Lot): boolean {
    return (findCarried(this.view.players.get(peerId)?.items ?? [], lot.name)?.quantity ?? 0) >= lot.quantity;
  }

  /**
   * DM: what the players carry once these lots have changed hands, ahead of their own word,
   * so that the same item cannot be sent or swapped away twice in the meantime.
   */
  private settleCarried(moves: ReadonlyArray<[from: string, to: string, lot: Lot]>): void {
    const players = new Map(this.view.players);
    for (const [from, to, lot] of moves) {
      for (const [id, by] of [[from, -lot.quantity], [to, lot.quantity]] as const) {
        const p = players.get(id);
        if (p) players.set(id, { ...p, items: shownItems(gainItem([...(p.items ?? [])], lot.name, by)) });
      }
    }
    this.set({ players });
  }

  /** Can this player send an item now? One at a time, or a quick second tap would send what is already gone. */
  maySend(): boolean {
    const { game } = this.view;
    return game?.phase === 'live' && !!game.turns && !!this.dm() && !this.isDm() && !this.sending;
  }

  /** Send another player something from this player's items. The DM's device moves it in the record, and both bags follow that. */
  sendItem(peerId: string, name: string, quantity: number): boolean {
    if (!this.maySend() || peerId === this.selfId || !isQuantity(quantity)) return false;
    const at = this.port.now();
    this.seq += 1;
    this.sending = { id: `${at.toString(36)}:${this.seq.toString(36)}`, at };
    this.set({});
    this.port.sendTo(this.view.game!.dm, { t: 'send', id: this.sending.id, game: this.view.game!.id, to: peerId, item: name, quantity });
    return true;
  }

  private handOver(from: string, message: Record<string, unknown>): void {
    const { game, players } = this.view;
    const id = `${from} ${readText(message.id, 60)}`;
    const to = readText(message.to, 200);
    const item = typeof message.item === 'string' ? cleanItemName(message.item) : '';
    const { quantity } = message;
    const byWho = players.get(from)?.character.name;
    const who = players.get(to)?.character.name;
    if (!this.isDm() || game?.phase !== 'live' || message.game !== game.id || this.handed.has(id)) return;
    if (!byWho || !who || to === from || to === this.selfId || !item || !isQuantity(quantity) || !this.carries(from, { name: item, quantity })) return;
    const less = this.withItem(game.shares, from, 'sent', item, quantity);
    const shares = less && this.withItem(less, to, 'given', item, quantity);
    if (!shares) return;
    this.handed.add(id);
    this.change({ shares });
    this.settleCarried([[from, to, { name: item, quantity }]]);
    this.write({ kind: 'sent', by: from, byWho, to, who, item, quantity });
  }

  /** Offer another player a swap: some of an item of ours for some of theirs. A new offer replaces this player's last. */
  offerSwap(peerId: string, give: Lot, want: Lot): boolean {
    const { game } = this.view;
    if (game?.phase !== 'live' || !game.turns || !this.dm() || this.isDm() || peerId === this.selfId || !readLot(give) || !readLot(want)) return false;
    this.seq += 1;
    this.port.sendTo(game.dm, { t: 'offer', id: `${this.port.now().toString(36)}:${this.seq.toString(36)}`, game: game.id, to: peerId, give, want });
    return true;
  }

  /** Accept or turn down a swap `from` offered us; or, with our own id, take our offer back. */
  answerSwap(from: string, yes: boolean): void {
    const { game } = this.view;
    const offer = game?.offers[from];
    if (offer && this.dm() && (from === this.selfId || offer.to === this.selfId)) this.port.sendTo(game.dm, { t: 'answer', game: game.id, from, id: offer.id, yes });
  }

  private takeOffer(from: string, message: Record<string, unknown>): void {
    const { game, players } = this.view;
    const [id, to, give, want] = [readText(message.id, 60), readText(message.to, 200), readLot(message.give), readLot(message.want)];
    if (!this.isDm() || game?.phase !== 'live' || message.game !== game.id || from === this.selfId || to === this.selfId) return;
    if (!id || !give || !want || to === from || !players.has(from) || !players.has(to) || !this.carries(from, give) || !this.carries(to, want)) return;
    this.change({ offers: { ...game.offers, [from]: { id, to, give, want } } });
  }

  private settleOffer(sender: string, message: Record<string, unknown>): void {
    const { game, players } = this.view;
    const from = readText(message.from, 200);
    const offer = game?.offers[from];
    if (!this.isDm() || game?.phase !== 'live' || message.game !== game.id || !offer || offer.id !== message.id) return;
    if (sender !== from && sender !== offer.to) return;
    const offers = without(game.offers, from);
    const [byWho, who] = [players.get(from)?.character.name, players.get(offer.to)?.character.name];
    // Either may have parted with their half since the offer was made: then there is no swap.
    if (sender === from || message.yes !== true || !byWho || !who || !this.carries(from, offer.give) || !this.carries(offer.to, offer.want)) { this.change({ offers }); return; }
    // Both halves or neither.
    const moves: Array<[string, 'given' | 'sent', Lot]> = [[from, 'sent', offer.give], [offer.to, 'given', offer.give], [offer.to, 'sent', offer.want], [from, 'given', offer.want]];
    const shares = moves.reduce<Shares | null>((held, [id, side, lot]) => held && this.withItem(held, id, side, lot.name, lot.quantity), game.shares);
    if (!shares) { this.change({ offers }); return; }
    this.change({ offers, shares });
    this.settleCarried([[from, offer.to, offer.give], [offer.to, from, offer.want]]);
    this.write({ kind: 'swap', by: from, byWho, to: offer.to, who, gave: offer.give, got: offer.want });
  }

  /** Tell what the danger around this player is. */
  tellScene(peerId: string, raw: string): void {
    const danger = this.view.game?.dangers[peerId];
    const scene = readText(raw, MAX_STORY_LENGTH);
    const who = this.view.players.get(peerId)?.character.name ?? this.view.game?.shares[peerId]?.name;
    if (!danger || danger.told || !scene || !who || !this.isDm()) return;
    this.passDanger(peerId);
    this.write({ kind: 'scene', text: scene, level: danger.level, who });
  }

  /** Leave a danger without a scene; it still marks its square. */
  passDanger(peerId: string): void {
    const { [peerId]: danger, ...others } = this.view.game?.dangers ?? {};
    if (danger) this.change({ dangers: { ...others, [peerId]: { ...danger, told: true } } });
  }

  narrate(raw: string): void {
    const story = readText(raw, MAX_STORY_LENGTH);
    if (story && this.isDm()) this.write({ kind: 'story', text: story });
  }

  /**
   * Move a piece. While it is still being dragged (`done` false) the room gets
   * a few places a second. Set down on another square of a running game, it
   * rolls for what that square holds.
   */
  move(peerId: string, place: Place, done = true): void {
    const { game, players } = this.view;
    if (!game || !this.isDm() || !players.has(peerId)) return;
    const from = this.liftedFrom.get(peerId) ?? squareOf(this.placeOf(peerId)!);
    const now = this.port.now();
    const send = done || now - this.lastDragSent >= DRAG_SEND_MS;
    if (send) this.lastDragSent = now;
    const places = this.placesWith(peerId, place);
    if (!done) {
      this.liftedFrom.set(peerId, from);
      this.change({ places }, send);
      return;
    }
    this.liftedFrom.delete(peerId);
    // Carried to another square, the DM has answered whatever the piece was asking.
    const answered = !!game.asks[peerId] && !sameSquare(from, squareOf(place));
    this.setDown(peerId, from, places, answered ? without(game.asks, peerId) : game.asks);
    if (answered) this.pass(peerId);
  }

  /** Move a piece where a roll takes it. */
  private step(peerId: string, place: Place, asks: GameState['asks']): void {
    this.setDown(peerId, squareOf(this.placeOf(peerId)!), this.placesWith(peerId, place), asks);
  }

  /** Places of people who left are kept for their return, up to the limit. */
  private placesWith(peerId: string, place: Place): GameState['places'] {
    const kept = Object.entries(without(this.view.game!.places, peerId)).slice(-(MAX_PEOPLE - 1));
    return { ...Object.fromEntries(kept), [peerId]: place };
  }

  /** Record a piece at rest; on a locked square of a running game it unlocks what is there, unless it is the DM's own. */
  private setDown(peerId: string, from: Square, places: GameState['places'], asks: GameState['asks']): void {
    const square = squareOf(places[peerId]);
    if (this.view.game!.phase !== 'live' || peerId === this.selfId || sameSquare(from, square)) { this.change({ places, asks }); return; }
    const { opened, dangers } = this.view.game!;
    const who = this.view.players.get(peerId)!.character.name;
    const before = foundAt(opened, square);
    if (before) {
      this.change({ places, asks, dangers: without(dangers, peerId) });
      this.write({ kind: 'revisit', to: peerId, who, found: before });
      return;
    }
    const find = this.rollFor(peerId);
    const had = healthOf(this.view.game!.shares[peerId]);
    this.change({ places, asks, opened: withOpened(opened, square, find.found), ...this.afterFind(peerId, square, find) });
    this.write({ kind: 'square', to: peerId, who, ...find });
    const health = healthOf(this.view.game!.shares[peerId]);
    if (health !== had) this.write({ kind: 'health', to: peerId, who, health, by: health - had });
  }

  private rollFor(peerId: string): Find {
    const roll = this.port.roll ?? rollUpTo;
    const now = this.port.now();
    const { vault } = this.view.game!;
    const open = vault.length > 0 && !this.view.players.get(peerId)?.guest && now - (this.wonAt.get(peerId) ?? -Infinity) >= VAULT_REST_MS && !!this.port.canPay?.(peerId);
    const find = rollSquare(roll, open ? vault : []);
    if (find.found !== 'vault') return find;
    if (!this.port.award?.(peerId, find.asset, microsOf(find.amount))) return { found: 'empty', amount: 0 };
    this.wonAt.set(peerId, now);
    return find;
  }

  /** The record once a player has entered `square` and found this there. */
  private afterFind(peerId: string, square: Square, find: Find): Pick<GameState, 'shares' | 'dangers'> & Partial<Pick<GameState, 'vault'>> {
    const { shares, dangers, vault } = this.view.game!;
    const { [peerId]: _behind, ...elsewhere } = dangers;
    const name = this.view.players.get(peerId)!.character.name;
    const { [peerId]: share = { name, found: {}, dangers: 0 }, ...rest } = shares;
    const others = Object.fromEntries(Object.entries(rest).slice(-(MAX_PEOPLE - 1)));
    if (find.found === 'empty') return { shares, dangers: elsewhere };
    if (find.found === 'danger') {
      return {
        shares: { ...others, [peerId]: { ...share, name, dangers: share.dangers + 1, ...(find.amount > HARMFUL_DANGER ? { health: Math.max(0, healthOf(share) - 1) } : {}) } },
        dangers: { ...elsewhere, [peerId]: { level: find.amount, square, told: false } },
      };
    }
    if (find.found === 'vault') {
      const held = vault.find((a) => a.id === find.asset);
      return { ...this.paidFrom(peerId, { id: find.asset, ticker: find.ticker, left: held?.left ?? 0 }, microsOf(find.amount)), dangers: elsewhere };
    }
    const found = { ...share.found, [find.found]: (share.found[find.found] ?? 0) + find.amount };
    return { shares: { ...others, [peerId]: { ...share, name, found } }, dangers: elsewhere };
  }
}

/** How far the game in a player's record is, for someone not in the room. */
export function phaseIn(raw: unknown): Phase | null {
  return readGame((raw as { game?: unknown } | null)?.game)?.phase ?? null;
}

/** Is this the question of someone choosing a game? Every table answers it, whichever room it was asked in. */
export const isPeek = (raw: unknown): boolean => (raw as { t?: unknown } | null)?.t === 'peek';

/** For someone not in the room yet: the name of `from` if this message shows them in the DM's seat, null if it shows they are not, undefined if it doesn't say. */
export function seatedDm(from: string, raw: unknown): string | null | undefined {
  const message = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (message.t !== 'me') return undefined;
  const character = readCharacter((message.player as { character?: unknown } | undefined)?.character);
  return character && readGame(message.game)?.dm === from ? character.name : null;
}
