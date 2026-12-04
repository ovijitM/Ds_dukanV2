import { formatUsdt4 } from '@dsdukan/shared';
import { Types } from 'mongoose';

/** Converts a valid USDT string into a Mongoose Decimal128 rounded down to 4 decimals. */
export function toDecimal128(value: string): Types.Decimal128 {
  return Types.Decimal128.fromString(formatUsdt4(value));
}

/** Formats a Mongoose Decimal128 or string into a canonical 4-decimal USDT string. */
export function fromDecimal128(value: Types.Decimal128 | string | null | undefined): string {
  if (value === null || value === undefined) {
    return '0.0000';
  }
  return formatUsdt4(typeof value === 'string' ? value : value.toString());
}
