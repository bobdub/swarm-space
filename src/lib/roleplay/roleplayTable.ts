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
 * A player's d20 roll names a direction, and the DM's device carries it out:
 * over 10 the piece steps that way, on 10 the DM chooses, under 10 it stays.
 *
 * Pieces roll for what a new square holds on the DM's device, and the finds go
 * into the same record. The game's story is a second list, told by the DM and
 * completed from whoever holds more of it. Saved games are copied to everyone
 * at the table; each player says which ones they hold, and asks for the rest.
 *
 * A Dragon Master's own rewards (`vault`) join the squares' finds. The record
 * only shows them: they are paid by the DM's device alone, which goes by its
 * own ledger (`adventureVault.ts`), never by anything heard here.
 *
 * This keeps honest players in step. It does not stop a modified app.
 */
import { readCharacter, type Character } from './character';
import { rollUpTo } from './dice';
import { distance, landingPlace, PIECE_GAP, readPlace, type Place } from './globe';
import { isTale, MAX_STORY_LENGTH, mergeEntries, readEntry, readText, type LogEntry, type NewEntry, type TaleEntry } from './log';
import {
  gamePostText, joinTales, keepSave, MAX_PEOPLE, MAX_SAVES, newestPage, readPlaces, readSave, readSaves, readShares, readTale, taleMark, talePages, wantsSave,
  type SavedGame, type Shares,
} from './savedGame';
import { amountOf, microsOf, readPool, type Sum, type VaultAsset } from './vaultPool';
import { isDirection, readFind, readSquare, rollSquare, sameSquare, squareOf, stepPlace, type Direction, type Find, type Square } from './squares';

export type Phase = 'waiting' | 'live' | 'ended';

/** A danger somebody's piece stands in, until it moves to another square. */
export interface Danger {
  level: number;
  square: Square;
  /** The DM has told its scene, or passed it over. */
  told: boolean;
}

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
}

export interface Player { character: Character; spawn: Place; /** Plays without an account. */ guest?: true }

export interface TableView {
  players: ReadonlyMap<string, Player>;
  game: GameState | null;
  log: readonly LogEntry[];
  /** This game's whole story, however long the log has grown. */
  tale: readonly TaleEntry[];
  /** Newest first. */
  saves: readonly SavedGame[];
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
  /** DM only: can this player be sent tokens? */
  canPay?(peerId: string): boolean;
  /** DM only: owe this player some of the vault, to be paid at once. False when it can't be noted down. */
  award?(peerId: string, asset: string, micros: number): boolean;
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
    vault: readPool(g.vault),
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
      t: 'me', player: players.get(this.selfId), game, tale: [tale.length, taleMark(tale)],
      saves: saves.map((s) => [s.id, s.at, s.tale.length]), ...extra,
    };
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
    this.announce();
  }

  remove(peerId: string): void {
    this.heardAt.delete(peerId);
    if (peerId === this.selfId || !this.view.players.has(peerId)) return;
    const players = new Map(this.view.players);
    players.delete(peerId);
    this.set({ players });
  }

  receive(from: string, raw: unknown): void {
    if (from === this.selfId || !raw || typeof raw !== 'object') return;
    const message = raw as Record<string, unknown>;
    if (this.view.players.has(from)) this.heardAt.set(from, this.port.now());
    if (message.t === 'peek') { if (this.isDm()) this.port.sendTo(from, this.me()); }
    // Somebody looks on through a stream: they get our record and lines, and no seat.
    else if (message.t === 'watch') this.port.sendTo(from, this.me({ log: newestPage(this.ownLog().slice(-MAX_LOG_SENT)) }));
    else if (message.t === 'me') this.receiveMe(from, message);
    else if (message.t === 'game') this.receiveGame(from, message.game);
    else if (message.t === 'log') {
      const entry = readEntry(message.entry, from, this.port.now());
      // Rolls are anyone's; only the DM starts, ends and tells the story.
      if (!entry || (entry.kind !== 'roll' && this.view.game && this.view.game.dm !== from)) return;
      const heard = this.view.log.some((e) => e.id === entry.id);
      this.addToLog([entry]);
      // Only a roll arriving now moves a piece, never one repeated from someone's history.
      if (!heard && entry.kind === 'roll' && this.isDm()) this.follow(from, entry);
      if (isTale(entry) && this.view.game?.dm === from) this.addToTale([entry]);
    } else if (message.t === 'tale') this.receiveTale(from, message);
    else if (message.t === 'want') this.sendSave(this.view.saves.find((s) => s.id === message.id), from);
    else if (message.t === 'save') this.receiveSave(from, message.save);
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
    const raw = message.player as { character?: unknown; spawn?: unknown; guest?: unknown } | undefined;
    const character = readCharacter(raw?.character);
    const spawn = readPlace(raw?.spawn);
    const known = this.view.players.has(from);
    if (!character || !spawn || (!known && this.view.players.size >= MAX_PEOPLE)) return;
    this.heardAt.set(from, this.port.now());
    const held = this.view.players.get(from);
    const player: Player = { character, spawn, ...(raw?.guest === true ? { guest: true } : {}) };
    if (JSON.stringify(held) !== JSON.stringify(player)) {
      this.set({ players: new Map(this.view.players).set(from, player) });
    }
    this.receiveGame(from, message.game);
    if (Array.isArray(message.log)) {
      const now = this.port.now();
      this.addToLog(message.log.slice(-MAX_LOG_SENT).map((e) => readEntry(e, from, now)).filter((e): e is LogEntry => !!e));
    }
    this.makeRoom(from, !known);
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
    const held = this.view.game;
    if (!next || (held && !isNewer(next, held))) return;
    // A DM who reloaded may have sat down again before hearing of their own game.
    const returning = !!held && held.dm === this.selfId && next.dm === this.selfId && !held.id && next.term > held.term;
    if (held && !returning && from !== next.dm && from !== held.dm) return;
    // Lines told before the first game belong to it; those of a finished one do not follow into the next.
    this.set({ game: next, ...(held?.id && held.id !== next.id ? { tale: [] } : {}) });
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

  /** Tell the room a d20 roll; the DM's device moves the piece by it. */
  roll(value: number, toward: Direction): void {
    const entry = this.write({ kind: 'roll', sides: 20, value, toward });
    if (entry.kind === 'roll' && this.isDm()) this.follow(this.selfId, entry);
  }

  private follow(peerId: string, roll: Extract<LogEntry, { kind: 'roll' }>): void {
    const { game, players } = this.view;
    // A piece in the DM's hand stays there.
    if (game?.phase !== 'live' || !players.has(peerId) || roll.sides !== 20 || !roll.toward || this.liftedFrom.has(peerId)) return;
    const next = stepPlace(this.placeOf(peerId)!, roll.toward);
    const asks = without(game.asks, peerId);
    if (next && roll.value > CHOICE_ROLL) this.step(peerId, next, asks);
    else if (next && roll.value === CHOICE_ROLL) this.change({ asks: { ...asks, [peerId]: { roll: roll.id, toward: roll.toward } } });
    else if (game.asks[peerId]) this.change({ asks });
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
  }

  /** Take the DM's seat while nobody in the room holds it. */
  claimDm(): boolean {
    if (this.dm()) return false;
    this.seat(this.selfId);
    return true;
  }

  /**
   * Sit down on entering as a Dragon Master. `heard` is false while the room
   * may still be about to say who sits there: taking the seat before that
   * would set aside a game this player was running before a reload.
   */
  takeSeat(heard: boolean): void {
    if (this.view.game || heard) this.claimDm();
  }

  handDmTo(peerId: string): void {
    if (this.isDm() && peerId !== this.selfId && this.view.players.has(peerId)) this.seat(peerId);
  }

  private seat(dm: string): void {
    const held = this.view.game;
    this.liftedFrom.clear();
    this.setGame({
      id: '', phase: 'waiting', endedAt: 0, places: {}, shares: {}, dangers: {}, asks: {}, ...held, vault: [],
      term: (held?.term ?? 0) + 1, rev: 0, dm, since: this.port.now(),
    });
  }

  private setGame(game: GameState, send = true): void {
    this.set({ game });
    if (send) this.port.broadcast({ t: 'game', game });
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
    // An opening told since the last game ended belongs to the new one.
    if (held.phase === 'ended') this.set({ tale: this.view.tale.filter((e) => e.at > held.endedAt) });
    this.change({ id: `${this.selfId}:${this.port.now().toString(36)}`, phase: 'live', shares: {}, dangers: {}, asks: {} });
    this.write({ kind: 'start' });
  }

  /** Ends the game for everyone. Returns the post it leaves behind, or null when there was no game to end. */
  end(): string | null {
    const { game, tale, saves } = this.view;
    if (!this.isDm() || game?.phase !== 'live') return null;
    const post = gamePostText(this.ownName(), tale, this.everyone());
    this.change({ phase: 'ended', endedAt: this.port.now(), dangers: {}, asks: {} });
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
      places: { ...game.places, ...standing }, shares: this.everyone(), tale,
    });
    this.write({ kind: 'save' });
    return true;
  }

  /** Continue a saved game: its story, its finds, and the pieces where they stood. */
  resume(id: string): boolean {
    const { game } = this.view;
    const save = this.view.saves.find((s) => s.id === id && !s.over);
    if (!save || !this.isDm() || !game || game.phase === 'live') return false;
    this.liftedFrom.clear();
    if (game.phase === 'ended') this.set({ tale: [] });
    this.change({ id, phase: 'live', places: { ...game.places, ...save.places }, shares: save.shares, dangers: {}, asks: {} });
    this.addToTale(save.tale);
    for (const tale of talePages(save.tale)) this.port.broadcast({ t: 'tale', id, tale });
    this.write({ kind: 'resume' });
    return true;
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
  private everyone(): Shares {
    const shares = { ...this.view.game?.shares };
    for (const [id, p] of this.view.players) {
      if (id !== this.selfId) shares[id] ??= { name: p.character.name, found: {}, dangers: 0 };
    }
    return shares;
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
    this.setDown(peerId, from, places, sameSquare(from, squareOf(place)) ? game.asks : without(game.asks, peerId));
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

  /** Record a piece at rest; on a new square of a running game it rolls for what is there. */
  private setDown(peerId: string, from: Square, places: GameState['places'], asks: GameState['asks']): void {
    const square = squareOf(places[peerId]);
    if (this.view.game!.phase !== 'live' || sameSquare(from, square)) { this.change({ places, asks }); return; }
    const find = this.rollFor(peerId);
    this.change({ places, asks, ...this.afterFind(peerId, square, find) });
    this.write({ kind: 'square', to: peerId, who: this.view.players.get(peerId)!.character.name, ...find });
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
        shares: { ...others, [peerId]: { ...share, name, dangers: share.dangers + 1 } },
        dangers: { ...elsewhere, [peerId]: { level: find.amount, square, told: false } },
      };
    }
    if (find.found === 'vault') {
      const micros = microsOf(find.amount);
      const won = { ...share.won, [find.asset]: { ticker: find.ticker, micros: (share.won?.[find.asset]?.micros ?? 0) + micros } };
      return {
        shares: { ...others, [peerId]: { ...share, name, won } },
        dangers: elsewhere,
        vault: vault.map((a) => (a.id === find.asset ? { ...a, left: a.left - micros } : a)),
      };
    }
    const found = { ...share.found, [find.found]: (share.found[find.found] ?? 0) + find.amount };
    return { shares: { ...others, [peerId]: { ...share, name, found } }, dangers: elsewhere };
  }
}

/** For someone not in the room yet: the name of `from` if this message shows them in the DM's seat, null if it shows they are not, undefined if it doesn't say. */
export function seatedDm(from: string, raw: unknown): string | null | undefined {
  const message = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (message.t !== 'me') return undefined;
  const character = readCharacter((message.player as { character?: unknown } | undefined)?.character);
  return character && readGame(message.game)?.dm === from ? character.name : null;
}
