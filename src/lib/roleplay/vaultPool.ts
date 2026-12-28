/**
 * The Dragon Master's own rewards as the squares see them: how likely each is
 * to turn up, and how much of it a piece finds. Pure arithmetic; the tokens
 * themselves are in `adventureVault.ts`.
 *
 * Amounts are whole micros (millionths of a token), so sums are exact.
 */
export const MICROS = 1_000_000;
/** Different rewards in one vault. */
export const MAX_VAULT_ASSETS = 6;

export interface VaultAsset {
  /** The wallet's id for the asset. */
  id: string;
  ticker: string;
  /** Micros stored for this adventure, and still to be won. */
  total: number;
  left: number;
  /** The smallest part that can be paid: a whole Credit, a millionth of most tokens. */
  step: number;
}

/** Each ordinary find has this weight. */
export const PLAIN_WEIGHT = 100;
/** A nearly empty reward keeps this much, so that the last of it can still be won. */
const LEAST_WEIGHT = 25;

/** Second roll, 1 to 100: up to `roll`, the piece finds this share of what was stored. */
const TIERS = [
  { roll: 60, share: 0.01 },
  { roll: 85, share: 0.03 },
  { roll: 97, share: 0.1 },
  { roll: 100, share: 0.25 },
] as const;

/** A full reward turns up as often as Gold, and less and less as it runs out; an empty one never. */
export const weightOf = ({ left, total }: VaultAsset): number =>
  (left > 0 ? Math.max(LEAST_WEIGHT, Math.min(PLAIN_WEIGHT, Math.round((left / total) * PLAIN_WEIGHT))) : 0);

/** What a second roll of `value` pays from `asset`, in micros. */
export function payoutOf(asset: VaultAsset, value: number): number {
  const { share } = TIERS.find((t) => value <= t.roll) ?? TIERS[TIERS.length - 1];
  return Math.min(asset.left, Math.ceil((asset.total * share) / asset.step) * asset.step);
}

export const amountOf = (micros: number): number => micros / MICROS;
export const microsOf = (amount: number): number => Math.round(amount * MICROS);
export const amountText = (amount: number, ticker: string): string =>
  `${amount.toLocaleString(undefined, { maximumFractionDigits: 6 })} ${ticker}`;

/** Can exactly this much of it be sent? */
export const isPayable = ({ left, step }: VaultAsset, micros: number): boolean => isMicros(micros) && micros <= left && micros % step === 0;

/** An amount of one asset. */
export interface Sum { amount: number; ticker: string }
export const sumsText = (sums: readonly Sum[]): string => sums.map((s) => amountText(s.amount, s.ticker)).join(', ');

const text = (v: unknown, max: number): v is string => typeof v === 'string' && !!v.trim() && v.length <= max;
export const isAssetId = (v: unknown): v is string => text(v, 160);
export const isTicker = (v: unknown): v is string => text(v, 32);
export const isMicros = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;

/** The vault as another player tells it. */
export function readPool(raw: unknown): VaultAsset[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_VAULT_ASSETS).flatMap((value) => {
    const { id, ticker, total, left, step } = (value ?? {}) as Record<string, unknown>;
    return isAssetId(id) && isTicker(ticker) && isMicros(total) && isMicros(step) && (left === 0 || isMicros(left)) && left <= total
      ? [{ id, ticker, total, left, step }] : [];
  });
}
