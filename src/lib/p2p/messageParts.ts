/**
 * Long messages over the mesh: cut into parts a data channel takes in one go,
 * and put back together, one at a time for each peer, never longer than the
 * reader allows.
 */
interface PartMesh {
  send: (channel: string, peerId: string, payload: unknown) => Promise<boolean>;
}

interface Part { id: string; i: number; of: number; text: string }

const PART_CHARS = 16 * 1024;

/** Send one message, in parts when it is long. False when the peer is gone. */
export async function sendInParts(mesh: PartMesh, channel: string, peerId: string, message: object): Promise<boolean> {
  const text = JSON.stringify(message);
  const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
  const of = Math.ceil(text.length / PART_CHARS);
  // All handed over in one go, so two messages never mix their parts.
  const sent = Array.from({ length: of }, (_, i) =>
    mesh.send(channel, peerId, { id, i, of, text: text.slice(i * PART_CHARS, (i + 1) * PART_CHARS) } satisfies Part));
  try { return (await Promise.all(sent)).every(Boolean); } catch { return false; }
}

export class PartInbox {
  private readonly open = new Map<string, { id: string; next: number; text: string }>();

  /** The whole message once its last part is here, otherwise null. */
  take(peerId: string, raw: unknown, maxChars: number): Record<string, unknown> | null {
    const part = raw as Partial<Part> | null;
    if (!part || typeof part !== 'object' || typeof part.id !== 'string' || typeof part.text !== 'string') return null;
    if (!Number.isInteger(part.i) || !Number.isInteger(part.of)) return null;
    const held = part.i === 0 ? { id: part.id, next: 0, text: '' } : this.open.get(peerId);
    if (!held || held.id !== part.id || held.next !== part.i || held.text.length + part.text.length > maxChars) {
      this.open.delete(peerId);
      return null;
    }
    const text = held.text + part.text;
    if (held.next + 1 < part.of!) {
      this.open.set(peerId, { id: held.id, next: held.next + 1, text });
      return null;
    }
    this.open.delete(peerId);
    try {
      const message: unknown = JSON.parse(text);
      return message && typeof message === 'object' ? message as Record<string, unknown> : null;
    } catch { return null; }
  }

  forget(peerId: string): void { this.open.delete(peerId); }
  /** Forget what those who left had begun. */
  keepOnly(peerIds: Set<string>): void { for (const peerId of [...this.open.keys()]) if (!peerIds.has(peerId)) this.open.delete(peerId); }
}
