import { describe, expect, it } from 'vitest';
import {
  computeRowCreditedUc,
  decomposeUcToPicks,
  evaluateSparkJobResult,
  parsePackageUnitUc,
  parseRewardsBonusUc,
} from '../src/modules/fulfillment/adapters/spark/spark-uc.util';

describe('spark-uc.util', () => {
  describe('parsePackageUnitUc', () => {
    it('extracts UC from apiPackageCode or packageName', () => {
      expect(parsePackageUnitUc('PUBG_60', '60 UC')).toBe(60);
      expect(parsePackageUnitUc('PUBG_1045', '1045 UC')).toBe(1045);
      expect(parsePackageUnitUc(null, '2785 UC')).toBe(2785);
      expect(parsePackageUnitUc(null, 'Prime Plus 1M')).toBeNull();
    });
  });

  describe('decomposeUcToPicks', () => {
    const cases: Array<[number, Record<string, number>, number]> = [
      [60, { '60': 1 }, 1],
      [120, { '60': 2 }, 2],
      [180, { '60': 3 }, 3],
      [325, { '325': 1 }, 1],
      [385, { '325': 1, '60': 1 }, 2],
      [660, { '660': 1 }, 1],
      [720, { '660': 1, '60': 1 }, 2],
      [1045, { '660': 1, '325': 1, '60': 1 }, 3],
      [1800, { '1800': 1 }, 1],
      [2125, { '1800': 1, '325': 1 }, 2],
      [2460, { '1800': 1, '660': 1 }, 2],
      [2785, { '1800': 1, '660': 1, '325': 1 }, 3],
      [3850, { '3850': 1 }, 1],
      [8100, { '8100': 1 }, 1],
      [40500, { '40500': 1 }, 1],
    ];

    it.each(cases)('decomposes %i UC into %j (%i codes)', (uc, expectedPicks, expectedCount) => {
      const res = decomposeUcToPicks(uc);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.picks).toEqual(expectedPicks);
        expect(res.totalCodes).toBe(expectedCount);
      }
    });

    it('rejects UC amounts requiring more than 10 codes per job', () => {
      // 40500 * 11 = 445500 -> 11 codes (> max 10)
      const res = decomposeUcToPicks(40500 * 11);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.reason).toMatch(/exceeding Spark limit of 10/);
      }
    });

    it('rejects non-decomposable UC amounts cleanly', () => {
      const res = decomposeUcToPicks(100);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.reason).toMatch(/Cannot decompose 100 UC/);
      }
    });
  });

  describe('parseRewardsBonusUc & computeRowCreditedUc (300+25 / 600+60 math)', () => {
    it('parses Spark Midasbuy bonus strings accurately', () => {
      expect(parseRewardsBonusUc('UC* 25')).toBe(25);
      expect(parseRewardsBonusUc('UC* 60')).toBe(60);
      expect(parseRewardsBonusUc('UC * 300')).toBe(300);
      expect(parseRewardsBonusUc('+60 UC')).toBe(60);
      expect(parseRewardsBonusUc('')).toBe(0);
      expect(parseRewardsBonusUc(null)).toBe(0);
    });

    it('computes 300 + "UC* 25" = 325 UC and 600 + "UC* 60" = 660 UC', () => {
      expect(
        computeRowCreditedUc({
          success: true,
          denomination: 300,
          order_details: { price: 300, rewards: 'UC* 25' },
        }),
      ).toBe(325);

      expect(
        computeRowCreditedUc({
          success: true,
          denomination: 600,
          order_details: { price: '600', rewards: 'UC* 60' },
        }),
      ).toBe(660);
    });
  });

  describe('evaluateSparkJobResult (3-layer validation)', () => {
    it('handles flat single-code object full success', () => {
      const evalRes = evaluateSparkJobResult({
        targetUc: 325,
        expectedCodes: 1,
        result: {
          success: true,
          denomination: 300,
          order_details: {
            price: 300,
            rewards: 'UC* 25',
            order_number: 'MB-ORDER-325',
            charac_name: 'SniperPro',
          },
        },
      });
      expect(evalRes.outcome).toBe('FULL_SUCCESS');
      expect(evalRes.creditedUc).toBe(325);
      expect(evalRes.remainingUc).toBe(0);
      expect(evalRes.midasbuyOrderNumbers).toEqual(['MB-ORDER-325']);
      expect(evalRes.characName).toBe('SniperPro');
    });

    it('detects partial combo failure with exact 600+60 and 300+25 UC math', () => {
      // 1045 UC = 660 + 325 + 60; 660 & 325 succeed, 60 fails with CODE_EXPIRED
      const evalRes = evaluateSparkJobResult({
        targetUc: 1045,
        expectedCodes: 3,
        result: {
          results: [
            {
              success: true,
              denomination: 600,
              order_details: {
                price: 600,
                rewards: 'UC* 60',
                order_number: 'MB-660-1',
                charac_name: 'AcePlayer',
              },
            },
            {
              success: true,
              denomination: 300,
              order_details: {
                price: 300,
                rewards: 'UC* 25',
                order_number: 'MB-325-2',
                charac_name: 'AcePlayer',
              },
            },
            {
              success: false,
              err_code: 'CODE_EXPIRED',
              msg: 'Voucher expired',
            },
          ],
        },
      });

      expect(evalRes.outcome).toBe('PARTIAL_SUCCESS');
      expect(evalRes.creditedUc).toBe(985); // 660 + 325
      expect(evalRes.remainingUc).toBe(60); // 1045 - 985
      expect(evalRes.midasbuyOrderNumbers).toEqual(['MB-660-1', 'MB-325-2']);
      expect(evalRes.characName).toBe('AcePlayer');
      expect(evalRes.errorCodes).toEqual(['CODE_EXPIRED']);
    });

    it('flags full failure when HTTP 200 + done has err_code rows', () => {
      const evalRes = evaluateSparkJobResult({
        targetUc: 660,
        expectedCodes: 1,
        result: {
          results: [
            {
              success: false,
              err_code: 'PLAYER_RISK_LIMITED',
              msg: 'Risk limited',
            },
          ],
        },
      });

      expect(evalRes.outcome).toBe('FULL_FAILURE');
      expect(evalRes.creditedUc).toBe(0);
      expect(evalRes.remainingUc).toBe(660);
      expect(evalRes.errorCodes).toEqual(['PLAYER_RISK_LIMITED']);
    });
  });
});
