/**
 * accountKept — something small in localStorage that belongs to whoever is
 * signed in: what they already took from the world today, for one.
 *
 * It only ever grows by joining, so two tabs, or two devices of one account
 * (`recordKinds.ts`), can each add to it and lose nothing. Without an account
 * it is the browser's own. An account that has none yet takes over what the
 * browser kept, once, as with supplies (`remix/harvestedInventory.ts`).
 */
import { SESSION_KEY, signedInMember } from './signedInMember';

export interface KeptKind<T> {
  key: string;
  empty: T;
  /** What storage or another device holds, or null when it is no such thing. */
  read(raw: unknown): T | null;
  /** Both together, less what no longer matters. The order must make no difference. */
  join(a: T, b: T): T;
  /** What was kept before this, under other names, and how to let go of it. */
  before?: { read(): T | null; drop(): void };
}

export class AccountKept<T> {
  private held: { owner: string | null; value: T } | null = null;
  private hooked = false;

  constructor(readonly kind: KeptKind<T>) {}

  /** What the signed-in member has. The same object until it changes. */
  now(): T { return this.load().value; }

  add(more: T): void { const { owner } = this.load(); this.take(owner, more); }

  /** For a member's other devices; null when nothing is stored here. */
  of(userId: string): T | null {
    if (this.load().owner === userId) this.held!.value = this.kind.join(this.held!.value, this.stored(userId) ?? this.kind.empty);
    return this.stored(userId);
  }

  /** Join in what came from another device, or was done here. */
  take(userId: string | null, more: T): void {
    const held = this.load();
    const mine = held.owner === userId;
    // Another tab may have added to it since.
    let value = this.kind.join(this.stored(userId) ?? this.kind.empty, more);
    if (mine) held.value = value = this.kind.join(held.value, value);
    this.store(userId, value);
  }

  /** Read it from storage again. */
  forget(): void { this.held = null; }

  private load(): { owner: string | null; value: T } {
    if (this.held) return this.held;
    this.hook();
    const owner = signedInMember();
    let value = this.stored(owner);
    if (!value) {
      value = (owner ? this.stored(null) : null) ?? this.kind.before?.read() ?? null;
      if (value && this.store(owner, value)) {
        this.kind.before?.drop();
        if (owner) try { localStorage.removeItem(this.kind.key); } catch { /* storage blocked */ }
      }
    }
    return (this.held = { owner, value: value ?? this.kind.empty });
  }

  private keyOf(userId: string | null): string { return userId ? `${this.kind.key}:${userId}` : this.kind.key; }

  private stored(userId: string | null): T | null {
    try { return this.kind.read(JSON.parse(localStorage.getItem(this.keyOf(userId)) ?? 'null')); } catch { return null; }
  }

  private store(userId: string | null, value: T): boolean {
    try { localStorage.setItem(this.keyOf(userId), JSON.stringify(value)); return true; } catch { return false; /* remembered until a reload */ }
  }

  private hook(): void {
    if (this.hooked || typeof window === 'undefined') return;
    this.hooked = true;
    const forget = () => this.forget();
    window.addEventListener('user-login', forget);
    window.addEventListener('user-logout', forget);
    window.addEventListener('storage', (e) => {
      if (e.key === null || e.key === SESSION_KEY || e.key.startsWith(this.kind.key)) forget();
    });
  }
}
