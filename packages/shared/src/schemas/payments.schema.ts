import { z } from 'zod';
import { DepositMethod } from '../enums';
import { positiveUsdtAmountSchema } from '../usdt';

const objectIdRegex = /^[a-fA-F0-9]{24}$/;

/** Canonical BSC-USD (BEP-20 USDT) contract address on BNB Smart Chain (18 decimals). */
export const BSC_USDT_CONTRACT = '0x55d398326f99059ff775485246999027b3197955' as const;

/** Minimum block confirmations required before crediting a BEP-20 USDT deposit. */
export const BSC_MIN_CONFIRMATIONS = 15;

/** Keccak-256 topic0 for ERC-20 `Transfer(address indexed from, address indexed to, uint256 value)`. */
export const ERC20_TRANSFER_TOPIC =
  '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef' as const;

/** Trims, lowercases, and validates an EVM 0x-prefixed 64-hex transaction hash. */
export const txHashSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^0x[a-f0-9]{64}$/, 'Must be a valid 0x-prefixed 64-hex transaction hash');

/** Trims, lowercases, and validates an EVM 0x-prefixed 40-hex BSC wallet address. */
export const evmAddressSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^0x[a-f0-9]{40}$/, 'Must be a valid 0x-prefixed 40-hex BSC wallet address');

/** Validation schema for creating a customer deposit intent. */
export const createDepositIntentSchema = z.object({
  method: z.nativeEnum(DepositMethod),
  requestedAmount: positiveUsdtAmountSchema.nullable().optional(),
});

/** Validation schema for Binance Pay Order ID + Sender Binance ID fallback verification. */
export const verifyBinanceFallbackSchema = z.object({
  depositId: z.string().regex(objectIdRegex, 'Invalid depositId').optional(),
  orderId: z.string().trim().min(1).max(128),
  senderBinanceId: z.string().trim().min(1).max(128),
});

/** Validation schema for Bybit Master Read-Only V5 internal transfer verification. */
export const verifyBybitDepositSchema = z.object({
  depositId: z.string().regex(objectIdRegex, 'Invalid depositId').optional(),
  txId: z.string().trim().min(1).max(128),
  senderBybitUid: z.string().trim().min(1).max(128),
});

/** Validation schema for submitting a BEP-20 USDT transaction hash (with optional sender wallet address) against a deposit intent. */
export const submitBep20TxHashSchema = z.object({
  depositId: z.string().regex(objectIdRegex, 'Invalid depositId'),
  txHash: txHashSchema,
  senderAddress: evmAddressSchema.optional(),
});

/** Validation schema for Finance manual deposit reconciliation (`CREDIT` or `MARK_EXPIRED`). */
export const reconcileDepositSchema = z
  .object({
    action: z.enum(['CREDIT', 'MARK_EXPIRED']),
    amount: positiveUsdtAmountSchema.optional(),
    note: z.string().trim().min(3).max(500),
  })
  .superRefine((data, ctx) => {
    if (data.action === 'CREDIT' && !data.amount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['amount'],
        message: 'Positive USDT amount is required when action is CREDIT',
      });
    }
  });

export type CreateDepositIntentDto = z.infer<typeof createDepositIntentSchema>;
export type VerifyBinanceFallbackDto = z.infer<typeof verifyBinanceFallbackSchema>;
export type VerifyBybitDepositDto = z.infer<typeof verifyBybitDepositSchema>;
export type SubmitBep20TxHashDto = z.infer<typeof submitBep20TxHashSchema>;
export type ReconcileDepositDto = z.infer<typeof reconcileDepositSchema>;
