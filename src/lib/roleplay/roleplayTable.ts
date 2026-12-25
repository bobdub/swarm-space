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
 * This keeps honest players in step. It does not stop a modified app.
 */
import { readCharacter, type Character } from './character';
import { isDie, type Die } from './dice';
import { distance, landingPlace, PIECE_GAP, readPlace, type Place } from './globe';

export type Phase = 'waiting' | 'live' | 'ended';

export interface GameState {
  term: number;
  rev: number;
  /** Mesh peer id of the Dragon-Master. */
  dm: string;
  /** When the DM took the seat. */
  since: number;
  phase: Phase;
  /** Pieces the DM has moved, by peer id. */
  places: Record<string, Place>;
}

export interface Player { character: Character; spawn: Place }

export type LogEntry = { id: string; from: string; name: string; at: number } & (
  | { kind: 'roll'; sides: Die; value: number }
  | { kind: 'story'; text: string }
  | { kind: 'start' | 'end' }
);
type NewEntry = { kind: 'roll'; sides: Die; value: number } | { kind: 'story'; text: string } | { kind: 'start' | 'end' };

export interface TableView {
  players: ReadonlyMap<string, Player>;
  game: GameState | null;
  log: readonly LogEntry[];
}

/** How the table reaches the room, and the clock and chance it uses. */
export interface TablePort {
  broadcast(message: unknown): void;
  sendTo(peerId: string, message: unknown): void;
  now(): number;
  random?(): number;
}

export const MAX_STORY_LENGTH = 1000;
const MAX_LOG = 200;
/** Own lines handed to a newcomer. */
const MAX_LOG_SENT = 40;
const MAX_PLACES = 100;
const MAX_PLAYERS = 100;
/** A dragged piece is sent this often at most. */
const DRAG_SEND_MS = 140;
/** Hidden tabs still speak about once a minute; quieter than this is gone. */
export const PLAYER_GONE_MS = 3 * 60_000;

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function readGame(raw: unknown): GameState | null {
  if (!raw || typeof raw !== 'object') return null;
  const g = raw as Record<string, unknown>;
  const dm = text(g.dm, 200);
  if (!dm || !Number.isSafeInteger(g.term) || !Number.isSafeInteger(g.rev) || !Number.isFinite(g.since)) return null;
  if (g.phase !== 'waiting' && g.phase !== 'live' && g.phase !== 'ended') return null;
  const places = Object.fromEntries(
    Object.entries(g.places && typeof g.places === 'object' ? g.places : {}).slice(0, MAX_PLACES)
      .map(([peerId, value]) => [peerId, readPlace(value)] as const)
      .filter((e): e is readonly [string, Place] => !!e[1]),
  );
  return { term: g.term as number, rev: g.rev as number, dm, since: g.since as number, phase: g.phase, places };
}

function readEntry(raw: unknown, from: string, now: number): LogEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  const id = text(e.id, 260);
  const name = text(e.name, 32);
  if (!id.startsWith(`${from}:`) || !name || typeof e.at !== 'number' || !Number.isFinite(e.at)) return null;
  const base = { id, from, name, at: Math.min(e.at, now) };
  if (e.kind === 'roll') {
    return isDie(e.sides) && Number.isInteger(e.value) && (e.value as number) >= 1 && (e.value as number) <= e.sides
      ? { ...base, kind: 'roll', sides: e.sides, value: e.value as number } : null;
  }
  if (e.kind === 'story') {
    const story = text(e.text, MAX_STORY_LENGTH);
    return story ? { ...base, kind: 'story', text: story } : null;
  }
  return e.kind === 'start' || e.kind === 'end' ? { ...base, kind: e.kind } : null;
}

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

  constructor(
    readonly selfId: string,
    character: Character,
    private readonly port: TablePort,
    savedLog: unknown = null,
  ) {
    const own = Array.isArray(savedLog)
      ? savedLog.map((e) => readEntry(e, selfId, port.now())).filter((e): e is LogEntry => !!e) : [];
    this.view = {
      players: new Map([[selfId, { character, spawn: landingPlace([], port.random) }]]),
      game: null,
      log: own.slice(-MAX_LOG),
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
    return { t: 'me', player: this.view.players.get(this.selfId), game: this.view.game, ...extra };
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
    if (message.t === 'me') this.receiveMe(from, message);
    else if (message.t === 'game') this.receiveGame(from, message.game);
    else if (message.t === 'log') {
      const entry = readEntry(message.entry, from, this.port.now());
      // Rolls are anyone's; only the DM starts, ends and tells the story.
      if (entry && (entry.kind === 'roll' || !this.view.game || this.view.game.dm === from)) this.addToLog([entry]);
    }
  }

  private receiveMe(from: string, message: Record<string, unknown>): void {
    const raw = message.player as { character?: unknown; spawn?: unknown } | undefined;
    const character = readCharacter(raw?.character);
    const spawn = readPlace(raw?.spawn);
    const known = this.view.players.has(from);
    if (!character || !spawn || (!known && this.view.players.size >= MAX_PLAYERS)) return;
    this.heardAt.set(from, this.port.now());
    const held = this.view.players.get(from);
    if (JSON.stringify(held) !== JSON.stringify({ character, spawn })) {
      this.set({ players: new Map(this.view.players).set(from, { character, spawn }) });
    }
    this.receiveGame(from, message.game);
    if (Array.isArray(message.log)) {
      const now = this.port.now();
      this.addToLog(message.log.slice(-MAX_LOG_SENT).map((e) => readEntry(e, from, now)).filter((e): e is LogEntry => !!e));
    }
    this.makeRoom(from, !known);
    if (!known || message.fresh === true) {
      this.port.sendTo(from, this.me({ log: this.ownLog().slice(-MAX_LOG_SENT) }));
    }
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
    if (held && from !== next.dm && from !== held.dm) return;
    this.set({ game: next });
  }

  private addToLog(entries: LogEntry[]): void {
    const have = new Set(this.view.log.map((e) => e.id));
    const fresh = entries.filter((e) => !have.has(e.id) && have.add(e.id));
    if (!fresh.length) return;
    this.set({ log: [...this.view.log, ...fresh].sort((a, b) => a.at - b.at).slice(-MAX_LOG) });
  }

  private write(entry: NewEntry): void {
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
    this.port.broadcast({ t: 'log', entry: full });
  }

  // ── Playing ──────────────────────────────────────────────────────────

  placeOf(peerId: string): Place | null {
    return this.view.game?.places[peerId] ?? this.view.players.get(peerId)?.spawn ?? null;
  }

  roll(sides: Die, value: number): void { this.write({ kind: 'roll', sides, value }); }

  /** Take the DM's seat while nobody in the room holds it. */
  claimDm(): boolean {
    if (this.dm()) return false;
    this.seat(this.selfId);
    return true;
  }

  handDmTo(peerId: string): void {
    if (this.isDm() && peerId !== this.selfId && this.view.players.has(peerId)) this.seat(peerId);
  }

  private seat(dm: string): void {
    const held = this.view.game;
    this.setGame({
      term: (held?.term ?? 0) + 1, rev: 0, dm, since: this.port.now(),
      phase: held?.phase ?? 'waiting', places: held?.places ?? {},
    });
  }

  private setGame(game: GameState, send = true): void {
    this.set({ game });
    if (send) this.port.broadcast({ t: 'game', game });
  }

  private change(part: Partial<Pick<GameState, 'phase' | 'places'>>, send = true): void {
    const held = this.view.game;
    if (held && this.isDm()) this.setGame({ ...held, ...part, rev: held.rev + 1 }, send);
  }

  start(): void {
    if (!this.isDm() || this.view.game?.phase === 'live') return;
    this.change({ phase: 'live' });
    this.write({ kind: 'start' });
  }

  end(): void {
    if (!this.isDm() || this.view.game?.phase !== 'live') return;
    this.change({ phase: 'ended' });
    this.write({ kind: 'end' });
  }

  narrate(raw: string): void {
    const story = text(raw, MAX_STORY_LENGTH);
    if (story && this.isDm()) this.write({ kind: 'story', text: story });
  }

  /** Move a piece. While it is still being dragged (`done` false) the room gets a few places a second. */
  move(peerId: string, place: Place, done = true): void {
    const { game, players } = this.view;
    if (!game || !this.isDm() || !players.has(peerId)) return;
    const now = this.port.now();
    const send = done || now - this.lastDragSent >= DRAG_SEND_MS;
    if (send) this.lastDragSent = now;
    // Places of people who left are kept for their return, up to the limit.
    const { [peerId]: _old, ...others } = game.places;
    const kept = Object.entries(others).slice(-(MAX_PLACES - 1));
    this.change({ places: { ...Object.fromEntries(kept), [peerId]: place } }, send);
  }
}
