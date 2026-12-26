/**
 * accountValue — a localStorage value that belongs to an account, not to the
 * browser.
 *
 * A member's is stored under `<key>:<user id>`; guests and signed-out visitors
 * share the plain key. What lies under the plain key, from before this or from
 * a guest, goes to the member who is signed in when they have none of their
 * own, and is taken away from there, so it reaches one account only.
 *
 * The session entry is read directly rather than through `auth.ts`, which
 * loads half the app and would make a circle with the stores that use this.
 */
import { networkScoped } from '@/lib/blockchain/network';

/** The signed-in member; null for guests and signed-out visitors. */
export function memberId(): string | null {
  try {
    const user = JSON.parse(localStorage.getItem(networkScoped('me')) ?? 'null') as { id?: unknown; _guest?: unknown } | null;
    return user && user._guest !== true && typeof user.id === 'string' ? user.id : null;
  } catch { return null; }
}

const moved = new Set<() => void>();
let known = memberId();
/** Somebody else signed in or out: everything held in memory is the last one's. */
function follow(): void {
  const now = memberId();
  if (now === known) return;
  known = now;
  for (const fn of [...moved]) fn();
}
if (typeof window !== 'undefined') {
  for (const name of ['user-login', 'user-logout']) window.addEventListener(name, follow);
  window.addEventListener('storage', (e) => { if (e.key === null || e.key === networkScoped('me')) follow(); });
}

/** Told when another member signs in here, or nobody is signed in any more. */
export function onMemberChange(fn: () => void): () => void {
  moved.add(fn);
  return () => { moved.delete(fn); };
}

const read = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };

export interface AccountValueOptions<T> {
  key: string;
  /** Make the value out of what was stored; `undefined` when nothing was, or it can't be read. */
  parse(raw: unknown): T;
  /** As it is stored, when that isn't the value itself. */
  store?(value: T): unknown;
  /** The value as an earlier release kept it, when the plain key holds nothing. Takes it away from there. */
  legacy?(): T | undefined;
}

export class AccountValue<T> {
  private held: { value: T } | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly options: AccountValueOptions<T>) {
    onMemberChange(() => this.reread());
    if (typeof window !== 'undefined') {
      // Another tab wrote it, or storage was cleared.
      window.addEventListener('storage', (e) => {
        if (e.key === null || e.key === options.key || e.key === this.keyOf(known)) this.reread();
      });
    }
  }

  /** The value of whoever is here now. The same object until it changes. */
  get(): T {
    this.held ??= { value: this.parsed(this.text(known)) };
    return this.held.value;
  }

  /** Change the value of whoever is here now. */
  set(next: T | ((now: T) => T)): void {
    // The session may have moved on before its event: never write one account's value over another's.
    follow();
    const value = typeof next === 'function' ? (next as (now: T) => T)(this.get()) : next;
    this.write(known, value);
    this.held = { value };
    this.tell();
  }

  /** What is stored for this member; null when nothing is, or their storage was cleared. */
  of(userId: string): T | null {
    const text = this.text(userId);
    return text === null ? null : this.parsed(text);
  }

  /** Store a value for this member, from another of their devices. */
  put(userId: string, value: T): void {
    this.write(userId, value);
    follow();
    if (userId === known) { this.held = { value }; this.tell(); }
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  /** Read it from storage again. */
  reread(): void {
    this.held = null;
    this.tell();
  }

  private keyOf(userId: string | null): string {
    return userId ? `${this.options.key}:${userId}` : this.options.key;
  }

  private text(userId: string | null): string | null {
    const own = read(this.keyOf(userId));
    if (own !== null) return own;
    // Only for whoever is signed in: it can't be told whose it was, but it was theirs to use.
    if (userId !== memberId()) return null;
    const plain = userId ? read(this.options.key) : null;
    try {
      if (plain !== null) {
        localStorage.setItem(this.keyOf(userId), plain);
        localStorage.removeItem(this.options.key);
        return plain;
      }
      const old = this.options.legacy?.();
      if (old === undefined) return null;
      this.write(userId, old);
      return read(this.keyOf(userId));
    } catch { return plain; }
  }

  private parsed(text: string | null): T {
    let raw: unknown;
    try { raw = text === null ? undefined : JSON.parse(text); } catch { /* unreadable: as if nothing was stored */ }
    return this.options.parse(raw);
  }

  private write(userId: string | null, value: T): void {
    try {
      localStorage.setItem(this.keyOf(userId), JSON.stringify(this.options.store ? this.options.store(value) : value));
    } catch { /* full or blocked: it lasts until the page is left */ }
  }

  private tell(): void {
    for (const fn of [...this.listeners]) { try { fn(); } catch (err) { console.warn('[accountValue] listener failed', this.options.key, err); } }
  }
}
