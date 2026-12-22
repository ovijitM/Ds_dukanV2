import { DepositExceptionCode, DepositMethod, DepositStatus } from '@dsdukan/shared';

export const BINANCE_PAY_CLIENT = 'BINANCE_PAY_CLIENT';
export const BYBIT_PAY_CLIENT = 'BYBIT_PAY_CLIENT';
export const BSC_RPC_CLIENT = 'BSC_RPC_CLIENT';
export const PAYMENTS_QUEUE_TRANSPORT = 'PAYMENTS_QUEUE_TRANSPORT';

export interface BinancePayTransactionRecord {
  transactionId: string;
  orderId: string;
  transactionTime: number;
  amount: string;
  currency: string;
  note: string | null;
  payerBinanceId: string | null;
  raw?: Record<string, unknown>;
}

export interface BinancePollSummary {
  expiredCount: number;
  fetchedTransactions: number;
  matchedCredited: number;
  exceptionsRecorded: number;
  ignoredCount: number;
}

/** Read-only Binance Pay SAPI client interface. */
export interface IBinancePayClient {
  isConfigured(): boolean;
  fetchRecentTransactions(params: {
    startTime?: number;
    endTime?: number;
    limit?: number;
  }): Promise<BinancePayTransactionRecord[]>;
}

export interface BybitInternalDepositRecord {
  txID: string;
  fromMemberId: string;
  coin: string;
  amount: string;
  status: number;
  createdTime: number;
  raw?: Record<string, unknown>;
}

/** Read-only Bybit Master V5 internal deposit client interface. */
export interface IBybitPayClient {
  isConfigured(): boolean;
  queryInternalDepositByTxId(txId: string): Promise<BybitInternalDepositRecord | null>;
}

export interface BscTxLog {
  address: string;
  topics: string[];
  data: string;
  logIndex?: number;
}

export interface BscTxReceipt {
  transactionHash: string;
  blockNumber: number;
  status: number;
  from?: string | null;
  to?: string | null;
  logs: BscTxLog[];
}

export interface BscDecodedTransfers {
  usdtTotal: string;
  nonUsdtContracts: string[];
  senderAddress: string | null;
}

/** Read-only BSC JSON-RPC client interface with ABI decoding support. */
export interface IBscRpcClient {
  getTransactionReceipt(txHash: string): Promise<BscTxReceipt | null>;
  getLatestBlockNumber(): Promise<number>;
  getBlockTimestampMs(blockNumber: number): Promise<number>;
  decodeUsdtTransfersTo(receipt: BscTxReceipt, receivingAddress: string): BscDecodedTransfers;
}

/** Queue transport abstraction for scheduling asynchronous deposit verification jobs. */
export interface IPaymentsQueueTransport {
  enqueueBep20Verification(depositId: string, delayMs?: number): Promise<void>;
  close?(): Promise<void>;
}

export interface DepositView {
  id: string;
  depositCode: string;
  userId: string;
  userTelegramId: string | null;
  userUsername: string | null;
  method: DepositMethod;
  requestedAmount: string | null;
  creditedAmount: string;
  observedAmount: string | null;
  network: string | null;
  tokenContract: string | null;
  receivingAddress: string | null;
  senderAccountId: string | null;
  providerOrderId: string | null;
  providerTxId: string | null;
  txHash: string | null;
  blockNumber: number | null;
  confirmations: number | null;
  status: DepositStatus;
  exceptionCode: DepositExceptionCode | null;
  verifiedAt: Date | null;
  reconciledByStaffId: string | null;
  exceptionReason: string | null;
  providerTimestamp: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DepositDetailView extends DepositView {
  providerMeta: Record<string, unknown> | null;
}

export interface DepositsStatusSummary {
  pending: number;
  confirming: number;
  exception: number;
  verifiedCredited: number;
  expired: number;
  totalVerifiedUsdt: string;
}

export interface DepositsPageResult {
  items: DepositView[];
  total: number;
  page: number;
  limit: number;
  summary: DepositsStatusSummary;
}

export type DepositVerificationOutcome =
  | 'CREDITED'
  | 'CONFIRMING'
  | 'PROCESSING'
  | 'EXCEPTION'
  | 'REJECTED'
  | 'NOT_FOUND';

export interface DepositVerificationResult {
  outcome: DepositVerificationOutcome;
  deposit: DepositView | null;
  balanceAfter?: string;
  newlyCredited?: boolean;
  confirmations?: number;
  message?: string;
}

export interface ListDepositsQuery {
  search?: string;
  status?: DepositStatus;
  method?: DepositMethod;
  exceptionCode?: DepositExceptionCode;
  userId?: string;
  page?: number;
  limit?: number;
}

export interface CreditDepositParams {
  depositId: string;
  creditedAmount: string;
  observedAmount?: string | null;
  network?: string | null;
  tokenContract?: string | null;
  receivingAddress?: string | null;
  senderAccountId?: string | null;
  providerOrderId?: string;
  providerTxId?: string;
  txHash?: string;
  blockNumber?: number | null;
  confirmations?: number | null;
  providerTimestamp?: Date | null;
  providerMeta?: Record<string, unknown> | null;
  verifiedAt?: Date;
  reconciledByStaffId?: string | null;
  note?: string;
}

export interface RecordDepositExceptionParams {
  depositId: string;
  exceptionCode: DepositExceptionCode;
  exceptionReason: string;
  observedAmount?: string | null;
  network?: string | null;
  tokenContract?: string | null;
  receivingAddress?: string | null;
  senderAccountId?: string | null;
  providerOrderId?: string;
  providerTxId?: string;
  txHash?: string;
  blockNumber?: number | null;
  confirmations?: number | null;
  providerTimestamp?: Date | null;
  providerMeta?: Record<string, unknown> | null;
  notifyCustomer?: boolean;
  releaseTxHash?: boolean;
}
