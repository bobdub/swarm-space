/**
 * What goes between SwarmOS's node (os/node) and SWARM's page in Swarm Browser, as text. JSON, and with it what the two keep
 * in IndexedDB and JSON doesn't know: dates, bytes, maps, and keys of WebCrypto.
 *
 * A key can only go over when it was made to be taken out. On SwarmOS the page and the node are one person on one computer.
 */
type Tagged = { $: string; v?: unknown; [more: string]: unknown };

const VIEWS = new Map<string, new (bytes: ArrayBuffer) => ArrayBufferView>([Uint8Array, Uint8ClampedArray, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array,
  Float64Array, BigInt64Array, BigUint64Array, DataView].map((View) => [View.name, View]));

function toText(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}
function toBytes(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function outKey(key: CryptoKey): Promise<Tagged> {
  return { $: 'key', v: await crypto.subtle.exportKey('jwk', key), algorithm: await out(key.algorithm), usages: key.usages };
}

async function out(value: unknown): Promise<unknown> {
  if (value === undefined) return { $: 'undefined' };
  if (typeof value === 'bigint') return { $: 'bigint', v: String(value) };
  if (typeof value === 'number') return Number.isFinite(value) ? value : { $: 'number', v: String(value) };
  if (typeof value !== 'object' || value === null) return value;
  if (value instanceof Date) return { $: 'date', v: value.getTime() };
  if (value instanceof ArrayBuffer) return { $: 'ArrayBuffer', v: toText(new Uint8Array(value)) };
  if (ArrayBuffer.isView(value)) return { $: value.constructor.name, v: toText(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
  if (value instanceof CryptoKey) return outKey(value);
  if (value instanceof Blob) throw new DOMException('A Blob can not go to SwarmOS', 'DataCloneError');
  if (Array.isArray(value)) return Promise.all(value.map(out));
  if (value instanceof Map) return { $: 'Map', v: await out([...value]) };
  if (value instanceof Set) return { $: 'Set', v: await out([...value]) };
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
      const { algorithm, usages } = said as Tagged;
      return crypto.subtle.importKey('jwk', v as JsonWebKey, await back(algorithm) as AlgorithmIdentifier, true, usages as KeyUsage[]);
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
