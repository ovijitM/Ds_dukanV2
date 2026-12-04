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

/** Adds two signed USDT decimal strings with 4-decimal downward truncation. */
export function addUsdt(a: string, b: string): string {
  return roundDownUsdt4(parseUsdt(a).plus(parseUsdt(b)));
}

/** Subtracts two signed USDT decimal strings (a - b) with 4-decimal downward truncation. */
export function subUsdt(a: string, b: string): string {
  return roundDownUsdt4(parseUsdt(a).minus(parseUsdt(b)));
}

/** Compares two USDT decimal strings, returning -1, 0, or 1. */
export function compareUsdt(a: string, b: string): -1 | 0 | 1 {
  return parseUsdt(a).comparedTo(parseUsdt(b)) as -1 | 0 | 1;
}

/** Computes 1% referral commission rounded downward to 4 decimals; rejects negative amounts. */
export function computeReferralCommission1Pct(amount: string): string {
  const dec = parseUsdt(amount);
  if (dec.lt(0)) {
    throw new Error(`Referral commission amount must be non-negative, received: "${amount}"`);
  }
  return roundDownUsdt4(dec.mul('0.01'));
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
