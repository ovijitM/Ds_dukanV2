import Decimal from 'decimal.js';
import { z } from 'zod';

const UsdtDecimal = Decimal.clone({
  precision: 28,
  rounding: Decimal.ROUND_DOWN,
});

const STRICT_NUMERIC_REGEX = /^-?\d+(\.\d+)?$/;
const UNSIGNED_4DP_REGEX = /^\d+(\.\d{1,4})?$/;
const SIGNED_4DP_REGEX = /^-?\d+(\.\d{1,4})?$/;

/** Parses a strict decimal string (no whitespace or scientific notation) into a high-precision Decimal. */
export function parseUsdt(input: string): Decimal {
  if (typeof input !== 'string' || !STRICT_NUMERIC_REGEX.test(input)) {
    throw new Error(`Invalid USDT decimal string: "${String(input)}"`);
  }
  return new UsdtDecimal(input);
}

/** Truncates a USDT amount downward to exactly 4 decimal places. */
export function roundDownUsdt4(value: string | Decimal): string {
  const dec = typeof value === 'string' ? parseUsdt(value) : new UsdtDecimal(value);
  return dec.toDecimalPlaces(4, UsdtDecimal.ROUND_DOWN).toFixed(4);
}

/** Formats a valid USDT value to 4 fixed decimal places using downward rounding. */
export function formatUsdt4(value: string | Decimal): string {
  return roundDownUsdt4(value);
}

/** Multiplies a USDT unit price by a non-negative integer quantity with exact decimal precision. */
export function multiplyUsdt(unitPrice: string, quantity: number): string {
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new Error(`Quantity must be a non-negative integer, received: ${quantity}`);
  }
  const total = parseUsdt(unitPrice).mul(quantity);
  return roundDownUsdt4(total);
}

export const usdtAmountSchema = z
  .string()
  .regex(UNSIGNED_4DP_REGEX, 'Must be a non-negative USDT string with up to 4 decimals');

export const positiveUsdtAmountSchema = usdtAmountSchema.refine(
  (val) => parseUsdt(val).gt(0),
  'Amount must be greater than 0.0000 USDT',
);

export const signedUsdtAmountSchema = z
  .string()
  .regex(SIGNED_4DP_REGEX, 'Must be a valid USDT string with up to 4 decimals');

export { UsdtDecimal };
