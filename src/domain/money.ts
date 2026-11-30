/**
 * Checks that a finite number has at most two decimal places.
 */
export function hasAtMostTwoDecimals(value: number): boolean {
  if (!Number.isFinite(value)) {
    return false;
  }
  const scaled = value * 100;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

/**
 * Converts a decimal currency or percentage number into an integer scaled by 100
 * (cents for fixed amounts, basis points for percentages).
 */
export function toScaledInt(value: number): number {
  return Math.round(value * 100);
}

/**
 * Converts an integer scaled by 100 back to a number with at most 2 decimal places.
 */
export function fromScaledInt(scaled: number): number {
  return Number((scaled / 100).toFixed(2));
}

/**
 * Calculates percentage discount in cents from order total cents and basis points (100% = 10000).
 */
export function calculatePercentageDiscountCents(
  orderTotalCents: number,
  basisPoints: number
): number {
  return Math.round((orderTotalCents * basisPoints) / 10000);
}
