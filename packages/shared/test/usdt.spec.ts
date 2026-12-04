import { describe, expect, it } from 'vitest';
import {
  formatUsdt4,
  multiplyUsdt,
  positiveUsdtAmountSchema,
  roundDownUsdt4,
  signedUsdtAmountSchema,
  usdtAmountSchema,
} from '../src/usdt';

describe('USDT 4-decimal math & schema', () => {
  it('avoids JS float drift and rounds strictly downward at 4 decimals', () => {
    expect(roundDownUsdt4('0.1')).toBe('0.1000');
    expect(multiplyUsdt('0.1', 3)).toBe('0.3000');
    expect(roundDownUsdt4('12.34569')).toBe('12.3456');
    expect(formatUsdt4('99.5')).toBe('99.5000');
  });

  it('rejects >4 decimals, scientific notation, whitespace, and negative prices', () => {
    for (const invalid of ['1.99999', '1e-5', '-5.00', ' 1.00', 'abc', '']) {
      expect(usdtAmountSchema.safeParse(invalid).success).toBe(false);
    }
    expect(usdtAmountSchema.safeParse('0.0001').success).toBe(true);
    expect(usdtAmountSchema.safeParse('0').success).toBe(true);
    expect(usdtAmountSchema.safeParse('1500').success).toBe(true);
  });

  it('enforces positiveUsdtAmountSchema > 0 and signedUsdtAmountSchema negative support', () => {
    expect(positiveUsdtAmountSchema.safeParse('0.0000').success).toBe(false);
    expect(positiveUsdtAmountSchema.safeParse('0.0001').success).toBe(true);
    expect(signedUsdtAmountSchema.safeParse('-2.5000').success).toBe(true);
    expect(signedUsdtAmountSchema.safeParse('-2.50001').success).toBe(false);
  });
});
