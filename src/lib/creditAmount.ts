/** A Credits transfer moves a finite amount above zero; anything else is refused. */
export function isCreditAmount(amount: unknown): amount is number {
  return typeof amount === "number" && Number.isFinite(amount) && amount > 0;
}
