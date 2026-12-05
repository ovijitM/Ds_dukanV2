import { describe, expect, it } from 'vitest';
import {
  BSC_MIN_CONFIRMATIONS,
  BSC_USDT_CONTRACT,
  DepositMethod,
  ERC20_TRANSFER_TOPIC,
  createDepositIntentSchema,
  reconcileDepositSchema,
  submitBep20TxHashSchema,
  txHashSchema,
  verifyBinanceFallbackSchema,
  verifyBybitDepositSchema,
} from '../src';

describe('Phase 3 payments schemas and BSC constants', () => {
  it('exports canonical BSC USDT contract, Transfer topic, and 15 confirmation floor', () => {
    expect(BSC_USDT_CONTRACT).toBe('0x55d398326f99059ff775485246999027b3197955');
    expect(ERC20_TRANSFER_TOPIC).toBe(
      '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
    );
    expect(BSC_MIN_CONFIRMATIONS).toBe(15);
  });

  it('normalizes mixed-case txHash to lowercase and rejects malformed hashes', () => {
    const hash = '  0x' + 'AbCdEf01'.repeat(8) + '  ';
    expect(txHashSchema.parse(hash)).toBe('0x' + 'abcdef01'.repeat(8));
    expect(txHashSchema.safeParse('0x1234').success).toBe(false);
    expect(
      submitBep20TxHashSchema.parse({ depositId: '507f1f77bcf86cd799439011', txHash: hash }).txHash,
    ).toBe('0x' + 'abcdef01'.repeat(8));
  });

  it('validates deposit intent, Binance fallback, Bybit verify, and Finance reconcile DTOs', () => {
    expect(
      createDepositIntentSchema.parse({ method: DepositMethod.BINANCE_PAY_RO }).requestedAmount,
    ).toBeUndefined();
    expect(
      verifyBinanceFallbackSchema.parse({ orderId: ' 298347123 ', senderBinanceId: ' 98765432 ' }),
    ).toEqual({ orderId: '298347123', senderBinanceId: '98765432' });
    expect(
      verifyBybitDepositSchema.parse({ txId: ' BYB-123 ', senderBybitUid: ' 445566 ' }),
    ).toEqual({ txId: 'BYB-123', senderBybitUid: '445566' });

    expect(
      reconcileDepositSchema.safeParse({ action: 'CREDIT', note: 'Missing amount' }).success,
    ).toBe(false);
    expect(
      reconcileDepositSchema.parse({
        action: 'CREDIT',
        amount: '12.5000',
        note: 'Verified expired lookback transfer on Binance SAPI',
      }),
    ).toMatchObject({ action: 'CREDIT', amount: '12.5000' });
    expect(
      reconcileDepositSchema.parse({
        action: 'MARK_EXPIRED',
        note: 'Invalid non-USDT asset cannot be credited',
      }),
    ).toMatchObject({ action: 'MARK_EXPIRED' });
  });
});
