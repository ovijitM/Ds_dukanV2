import { describe, expect, it } from 'vitest';
import {
  addUsdt,
  compareUsdt,
  computeReferralCommission1Pct,
  formatUsdt4,
  multiplyUsdt,
  positiveUsdtAmountSchema,
  roundDownUsdt4,
  signedUsdtAmountSchema,
  subUsdt,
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

  it('performs signed USDT addition, subtraction, comparison, and 1% commission rounding', () => {
    expect(addUsdt('10.1234', '0.0006')).toBe('10.1240');
    expect(addUsdt('-0.2000', '1.0000')).toBe('0.8000');
    expect(subUsdt('0.2000', '0.4500')).toBe('-0.2500');
    expect(compareUsdt('1.0000', '0.9999')).toBe(1);
    expect(compareUsdt('-0.2000', '0.0000')).toBe(-1);
    expect(compareUsdt('2.5', '2.5000')).toBe(0);
    expect(computeReferralCommission1Pct('20.0000')).toBe('0.2000');
    expect(computeReferralCommission1Pct('1.9999')).toBe('0.0199');
    expect(computeReferralCommission1Pct('0.0099')).toBe('0.0000');
    expect(() => computeReferralCommission1Pct('-1.0000')).toThrow();
  });
});
