/** Local syntax evidence, not semantic evidence: broad prefixes carry clauses,
 * but a frequently mentioned noun must never lose its meaning. */
export const CONNECTIVE_PREFIXES = new Set(
  'as when while if then within beneath between beyond before after where through across under among since once though although whenever wherever until'.split(' '),
);
export const TISSUE_MIN_PATHS = 4;
const MAX_PREFIXES = 96;
const MAX_PATHS = 8;
export type TissueSnapshot = Array<[string, string[][]]>;

export class ConnectiveTissue {
  private paths = new Map<string, string[][]>();

  observe(sentence: string): void {
    const raw = sentence.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
    const prefix = raw[0];
    if (!prefix || !CONNECTIVE_PREFIXES.has(prefix)) return;
    const path = [...new Set(raw.slice(1).filter(w => w.length > 2 && !CONNECTIVE_PREFIXES.has(w)
      && !/^(the|and|for|with|its|our|their|was|are|that|this)$/.test(w)))].slice(0, 6);
    if (path.length < 2) return;
    const paths = this.paths.get(prefix) ?? [];
    // A new path must diverge from every recorded context, not be a repeat spike.
    if (paths.some(p => path.filter(w => p.includes(w)).length / Math.min(p.length, path.length) > 0.25)) return;
    if (paths.length < MAX_PATHS) paths.push(path);
    this.paths.set(prefix, paths);
    if (this.paths.size > MAX_PREFIXES) this.paths.delete(this.paths.keys().next().value ?? '');
  }

  isTissue(word: string): boolean { return CONNECTIVE_PREFIXES.has(word.toLowerCase()); }
  hasFanout(word: string): boolean { return (this.paths.get(word.toLowerCase())?.length ?? 0) >= TISSUE_MIN_PATHS; }
  serialize(): TissueSnapshot { return [...this.paths].map(([w, p]) => [w, p.map(x => [...x])]); }
  restore(snapshot: unknown): void {
    if (!Array.isArray(snapshot)) return;
    for (const entry of snapshot.slice(0, MAX_PREFIXES)) {
      if (!Array.isArray(entry) || !CONNECTIVE_PREFIXES.has(entry[0]) || !Array.isArray(entry[1])) continue;
      for (const path of entry[1].slice(0, MAX_PATHS)) {
        if (Array.isArray(path) && path.every(w => typeof w === 'string' && /^[\p{L}\p{N}_]+$/u.test(w))) {
          this.observe(`${entry[0]} ${path.join(' ')}`);
        }
      }
    }
  }
}