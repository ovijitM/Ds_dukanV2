import { describe, expect, it } from 'vitest';
import {
  addUsdt,
  compareUsdt,
  computeOrderNetProfit,
  computeReferralCommission,
  computeReferralCommission1Pct,
  formatUsdt4,
  getReferralTier,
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

  it('resolves referral tiers and computes net-profit tiered commissions accurately', () => {
    expect(getReferralTier(0)).toMatchObject({ tier: 1, name: 'Starter', ratePct: 1 });
    expect(getReferralTier(1)).toMatchObject({ tier: 1, name: 'Starter', ratePct: 1 });
    expect(getReferralTier(9)).toMatchObject({ tier: 1, name: 'Starter', ratePct: 1 });
    expect(getReferralTier(10)).toMatchObject({ tier: 2, name: 'Bronze', ratePct: 2 });
    expect(getReferralTier(19)).toMatchObject({ tier: 2, name: 'Bronze', ratePct: 2 });
    expect(getReferralTier(20)).toMatchObject({ tier: 3, name: 'Silver', ratePct: 3 });
    expect(getReferralTier(29)).toMatchObject({ tier: 3, name: 'Silver', ratePct: 3 });
    expect(getReferralTier(30)).toMatchObject({ tier: 4, name: 'Gold', ratePct: 5 });
    expect(getReferralTier(49)).toMatchObject({ tier: 4, name: 'Gold', ratePct: 5 });
    expect(getReferralTier(50)).toMatchObject({ tier: 5, name: 'Platinum', ratePct: 8 });
    expect(getReferralTier(250)).toMatchObject({ tier: 5, name: 'Platinum', ratePct: 8 });

    expect(computeOrderNetProfit('10.0000', '9.0000')).toBe('1.0000');
    expect(computeOrderNetProfit('10.0000', '10.0000')).toBe('0.0000');
    expect(computeOrderNetProfit('9.0000', '10.0000')).toBe('0.0000');

    expect(computeReferralCommission('1.0000', 1)).toBe('0.0100');
    expect(computeReferralCommission('1.0000', 2)).toBe('0.0200');
    expect(computeReferralCommission('1.0000', 3)).toBe('0.0300');
    expect(computeReferralCommission('1.0000', 5)).toBe('0.0500');
    expect(computeReferralCommission('1.0000', 8)).toBe('0.0800');
    expect(computeReferralCommission('0.0000', 8)).toBe('0.0000');
    expect(() => computeReferralCommission('-1.0000', 5)).toThrow();
    expect(() => computeReferralCommission('1.0000', -1)).toThrow();
    expect(() => computeReferralCommission('1.0000', 101)).toThrow();
  });
});
