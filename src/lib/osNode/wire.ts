/**
 * What goes between SwarmOS's node (os/node) and SWARM's page in Swarm Browser, as text. JSON, and with it what the two keep
 * in IndexedDB and JSON doesn't know: dates, bytes, maps, and keys of WebCrypto.
 *
 * A key that scripts may not take out goes over as well, and scripts may not take it out there either (`keepKeys`). On SwarmOS
 * the page and the node are one person on one computer.
 */
type Tagged = { $: string; v?: unknown; [more: string]: unknown };

const VIEWS = new Map<string, new (bytes: ArrayBuffer) => ArrayBufferView>([Uint8Array, Uint8ClampedArray, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array,
  Float64Array, BigInt64Array, BigUint64Array, DataView].map((View) => [View.name, View]));

/** Where the browser or Node does it itself that is ten times as fast, which whole files feel. */
type Quick = { toBase64?: () => string };
const Quick = Uint8Array as unknown as { fromBase64?: (text: string) => Uint8Array<ArrayBuffer> };
type NodeBytes = { from(what: ArrayBufferLike | string, at?: number | 'base64', size?: number): Uint8Array & { toString(how: 'base64'): string } };
const InNode = (globalThis as { Buffer?: NodeBytes }).Buffer;

function toText(bytes: Uint8Array): string {
  const quick = (bytes as Quick).toBase64?.() ?? InNode?.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  if (quick !== undefined) return quick;
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}
function toBytes(text: string): Uint8Array<ArrayBuffer> {
  if (Quick.fromBase64) return Quick.fromBase64(text);
  if (InNode) return new Uint8Array(InNode.from(text, 'base64'));
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** What is in the page's keys that scripts may not take out. Only this file reads it. */
const inside = new WeakMap<CryptoKey, JsonWebKey>();
let read = async (key: CryptoKey): Promise<JsonWebKey> => inside.get(key) ?? crypto.subtle.exportKey('jwk', key);
/** What is in a key the browser made before, and the app read for the person who moves to SwarmOS (move.ts). */
export function learnKey(key: CryptoKey, jwk: JsonWebKey): void { inside.set(key, jwk); }
/** Every key in a value, in the same order for a copy of it. */
export function keysOf(value: unknown, found = new Set<CryptoKey>(), seen = new Set<unknown>()): Set<CryptoKey> {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value) || seen.has(value)) return found;
  seen.add(value);
  if (value instanceof CryptoKey) found.add(value);
  else for (const each of value instanceof Map ? [...value.keys(), ...value.values()] : value instanceof Set ? value : Object.values(value)) keysOf(each, found, seen);
  return found;
}
/** As `structuredClone`, and what is known of the keys in it is known of their copies too. */
export function copyOf<T>(value: T): T {
  const copy = structuredClone(value);
  const copies = [...keysOf(copy)];
  [...keysOf(value)].forEach((key, at) => { const jwk = inside.get(key); if (jwk) inside.set(copies[at], jwk); });
  return copy;
}
/** SwarmOS's node can read every key it has (door.ts). */
export function readKeysWith(reader: (key: CryptoKey) => JsonWebKey): void { read = async (key) => reader(key); }

async function keyOf(jwk: JsonWebKey, algorithm: AlgorithmIdentifier, extractable: boolean, usages: readonly KeyUsage[]): Promise<CryptoKey> {
  const key = await crypto.subtle.importKey('jwk', { ...jwk, ext: true, key_ops: undefined }, algorithm, extractable, [...usages]);
  if (!extractable) inside.set(key, jwk);
  return key;
}

/** For the page: a key it makes and may not take out can be stored by SwarmOS from now on. Call it before any is made. */
export function keepKeys(): void {
  const { subtle } = crypto;
  const make = subtle.generateKey.bind(subtle) as (algorithm: AlgorithmIdentifier, extractable: boolean, usages: KeyUsage[]) => Promise<CryptoKey | CryptoKeyPair>;
  const closed = async (key: CryptoKey) => keyOf(await subtle.exportKey('jwk', key), key.algorithm, false, key.usages);
  subtle.generateKey = (async (algorithm: AlgorithmIdentifier, extractable: boolean, usages: KeyUsage[]) => {
    const made = await make(algorithm, true, usages);
    if (extractable) return made;
    return 'privateKey' in made ? { publicKey: made.publicKey, privateKey: await closed(made.privateKey) } : closed(made);
  }) as typeof subtle.generateKey;
}

async function outKey(key: CryptoKey): Promise<Tagged> {
  return { $: 'key', v: await read(key), algorithm: await out(key.algorithm), usages: key.usages, closed: !key.extractable };
}

async function out(value: unknown): Promise<unknown> {
  if (value === undefined) return { $: 'undefined' };
  if (typeof value === 'bigint') return { $: 'bigint', v: String(value) };
  // JSON has no zero below zero, which the brain's field is full of.
  if (Object.is(value, -0)) return { $: 'number', v: '-0' };
  if (typeof value === 'number') return Number.isFinite(value) ? value : { $: 'number', v: String(value) };
  if (typeof value !== 'object' || value === null) return value;
  if (value instanceof Date) return { $: 'date', v: value.getTime() };
  if (value instanceof ArrayBuffer) return { $: 'ArrayBuffer', v: toText(new Uint8Array(value)) };
  if (ArrayBuffer.isView(value)) return { $: value.constructor.name, v: toText(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
  if (value instanceof CryptoKey) return outKey(value);
  if (Array.isArray(value)) return Promise.all(value.map(out));
  if (value instanceof Map) return { $: 'Map', v: await out([...value]) };
  if (value instanceof Set) return { $: 'Set', v: await out([...value]) };
  // A Blob, a handle of a file and the like would arrive as nothing.
  const kind = Object.prototype.toString.call(value).slice(8, -1);
  if (kind !== 'Object') throw new DOMException(`A ${kind} can not go between SwarmOS and its window`, 'DataCloneError');
  const entries = await Promise.all(Object.entries(value).map(async ([name, each]) => [name, await out(each)] as const));
  const plain = Object.fromEntries(entries);
  // Data of its own that looks like one of ours.
  return '$' in plain ? { $: 'plain', v: entries } : plain;
}

async function back(said: unknown): Promise<unknown> {
  if (typeof said !== 'object' || said === null) return said;
  if (Array.isArray(said)) return Promise.all(said.map(back));
  if (!('$' in said)) return Object.fromEntries(await Promise.all(Object.entries(said).map(async ([name, each]) => [name, await back(each)] as const)));
  const { $: kind, v } = said as Tagged;
  switch (kind) {
    case 'undefined': return undefined;
    case 'bigint': return BigInt(v as string);
    case 'number': return Number(v);
    case 'date': return new Date(v as number);
    case 'ArrayBuffer': return toBytes(v as string).buffer;
    case 'Map': return new Map(await back(v) as [unknown, unknown][]);
    case 'Set': return new Set(await back(v) as unknown[]);
    case 'plain': return Object.fromEntries(await Promise.all((v as [string, unknown][]).map(async ([name, each]) => [name, await back(each)] as const)));
    case 'key': {
      const { algorithm, usages, closed } = said as Tagged;
      return keyOf(v as JsonWebKey, await back(algorithm) as AlgorithmIdentifier, closed !== true, usages as KeyUsage[]);
    }
  }
  const View = VIEWS.get(kind);
  if (!View) throw new Error(`SwarmOS sent something unknown: ${kind}`);
  return new View(toBytes(v as string).buffer);
}

/** JSON has every character of ours but half pairs, and those it writes as escapes. */
export const encode = async (value: unknown): Promise<string> => JSON.stringify(await out(value));
export const decode = async (text: string): Promise<unknown> => back(JSON.parse(text));

/** One side of the line. Both ends are served in the order things were said. */
export interface Line {
  send(text: string): void;
  onText(listener: (text: string) => void): void;
  onEnd(listener: () => void): void;
}

/**
 * Speaks in values over a line (`failed` hears what could not be said), and keeps their order though a key takes a moment to
 * write. What `hear` starts is not waited for: a long answer must not hold up what is said after it.
 */
export function speak<Said, Heard>(line: Line, hear: (said: Heard) => void, failed: (error: unknown, said?: Said) => void): (said: Said) => void {
  let outbox = Promise.resolve();
  let inbox = Promise.resolve();
  line.onText((text) => { inbox = inbox.then(async () => { hear(await decode(text) as Heard); }).catch(failed); });
  return (said) => { outbox = outbox.then(async () => line.send(await encode(said))).catch((error) => failed(error, said)); };
}
