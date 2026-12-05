import { BSC_USDT_CONTRACT, ERC20_TRANSFER_TOPIC, roundDownUsdt4 } from '@dsdukan/shared';
import {
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { formatUnits, Interface } from 'ethers';
import { BscDecodedTransfers, BscTxLog, BscTxReceipt, IBscRpcClient } from '../payments.types';

export const BSC_RPC_FETCHER = 'BSC_RPC_FETCHER';

const DEFAULT_RPC_TIMEOUT_MS = 10_000;
const ERC20_TRANSFER_INTERFACE = new Interface([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
]);

interface JsonRpcResponse<T> {
  jsonrpc?: string;
  id?: unknown;
  result?: T;
  error?: {
    code?: number;
    message?: string;
  };
}

interface RawRpcLog {
  address?: unknown;
  topics?: unknown;
  data?: unknown;
  logIndex?: unknown;
}

interface RawRpcReceipt {
  transactionHash?: unknown;
  blockNumber?: unknown;
  status?: unknown;
  from?: unknown;
  to?: unknown;
  logs?: unknown;
}

interface RawRpcBlock {
  timestamp?: unknown;
}

function parseRpcQuantity(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (/^0x[0-9a-fA-F]+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 16);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

function parseRpcTimestampMs(value: unknown): number | null {
  const numeric = parseRpcQuantity(value);
  if (numeric === null || numeric <= 0) {
    return null;
  }
  return numeric < 1_000_000_000_000 ? numeric * 1000 : numeric;
}

function normalizeEvmAddress(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim().toLowerCase();
  return /^0x[a-f0-9]{40}$/.test(trimmed) ? trimmed : null;
}

function safeEndpointLabel(endpoint: string): string {
  try {
    return new URL(endpoint).origin;
  } catch {
    return '[invalid-rpc-url]';
  }
}

/** Read-only BNB Smart Chain JSON-RPC failover client with ethers v6 ERC-20 ABI decoding. */
@Injectable()
export class BscRpcClient implements IBscRpcClient {
  private readonly logger = new Logger(BscRpcClient.name);
  private nextRequestId = 1;

  constructor(
    @Optional() private readonly configService?: ConfigService,
    @Optional()
    @Inject(BSC_RPC_FETCHER)
    private readonly customFetcher?: typeof fetch,
  ) {}

  private getFetcher(): typeof fetch {
    return this.customFetcher ?? globalThis.fetch;
  }

  private getConfigString(key: string): string {
    return (this.configService?.get<string>(key) ?? process.env[key] ?? '').trim();
  }

  private getRpcTimeoutMs(): number {
    const raw = this.getConfigString('BSC_RPC_TIMEOUT_MS');
    if (raw) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 100) {
        return Math.trunc(parsed);
      }
    }
    return DEFAULT_RPC_TIMEOUT_MS;
  }

  /** Returns deduplicated BSC JSON-RPC endpoints ordered primary first, followed by fallbacks. */
  getEndpoints(): string[] {
    const primary = this.getConfigString('BSC_RPC_PRIMARY_URL');
    const fallbackRaw = this.getConfigString('BSC_RPC_FALLBACK_URLS');
    const fallbacks = fallbackRaw
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);

    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const candidate of [primary, ...fallbacks]) {
      if (candidate && !seen.has(candidate)) {
        seen.add(candidate);
        ordered.push(candidate);
      }
    }
    return ordered;
  }

  /** Returns true when at least one BSC JSON-RPC endpoint is configured. */
  isConfigured(): boolean {
    return this.getEndpoints().length > 0;
  }

  private async callRpc<T>(
    method: string,
    params: unknown[],
    options: { allowNullResult?: boolean } = {},
  ): Promise<T> {
    const endpoints = this.getEndpoints();
    if (endpoints.length === 0) {
      throw new ServiceUnavailableException('No BSC RPC endpoints are configured');
    }

    const timeoutMs = this.getRpcTimeoutMs();
    const fetcher = this.getFetcher();
    let lastError = 'Unknown error';

    for (const endpoint of endpoints) {
      const label = safeEndpointLabel(endpoint);
      const requestId = this.nextRequestId;
      this.nextRequestId += 1;

      let res: Response;
      try {
        res = await fetcher(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: requestId,
            method,
            params,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err: unknown) {
        lastError = err instanceof Error ? err.message : String(err);
        this.logger.warn(`BSC RPC network/timeout error on ${label} (${method}): ${lastError}`);
        continue;
      }

      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        this.logger.warn(`BSC RPC HTTP ${res.status} on ${label} (${method}); trying next endpoint`);
        continue;
      }

      let payload: JsonRpcResponse<T> | null = null;
      try {
        payload = (await res.json()) as JsonRpcResponse<T>;
      } catch {
        lastError = 'Invalid JSON response';
        this.logger.warn(`BSC RPC returned invalid JSON on ${label} (${method})`);
        continue;
      }

      if (!payload || typeof payload !== 'object') {
        lastError = 'Empty JSON-RPC payload';
        continue;
      }

      if (payload.error) {
        lastError = payload.error.message?.trim() || `RPC error ${payload.error.code ?? 'unknown'}`;
        this.logger.warn(`BSC RPC error on ${label} (${method}): ${lastError}`);
        continue;
      }

      if (!('result' in payload)) {
        lastError = 'Missing JSON-RPC result field';
        this.logger.warn(`BSC RPC response missing result on ${label} (${method})`);
        continue;
      }

      if (payload.result === null && !options.allowNullResult) {
        lastError = 'Null JSON-RPC result';
        this.logger.warn(
          `BSC RPC returned null result on ${label} (${method}); trying next endpoint`,
        );
        continue;
      }

      return payload.result as T;
    }

    throw new ServiceUnavailableException(
      `All BSC RPC endpoints failed for ${method}: ${lastError}`,
    );
  }

  /** Queries `eth_getTransactionReceipt` with automatic endpoint failover; returns null while unmined. */
  async getTransactionReceipt(txHash: string): Promise<BscTxReceipt | null> {
    const normalizedHash = txHash.trim().toLowerCase();
    if (!normalizedHash) {
      return null;
    }

    const raw = await this.callRpc<RawRpcReceipt | null>(
      'eth_getTransactionReceipt',
      [normalizedHash],
      { allowNullResult: true },
    );
    if (!raw || typeof raw !== 'object') {
      return null;
    }

    const blockNumber = parseRpcQuantity(raw.blockNumber);
    if (blockNumber === null) {
      return null;
    }

    const status = parseRpcQuantity(raw.status) ?? 0;
    const rawLogs = Array.isArray(raw.logs) ? raw.logs : [];
    const logs: BscTxLog[] = [];

    for (const item of rawLogs) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const rawLog = item as RawRpcLog;
      const address =
        normalizeEvmAddress(rawLog.address) ??
        (typeof rawLog.address === 'string' ? rawLog.address.trim().toLowerCase() : '');
      const topics = Array.isArray(rawLog.topics)
        ? rawLog.topics.filter((t): t is string => typeof t === 'string')
        : [];
      const data = typeof rawLog.data === 'string' ? rawLog.data : '0x';
      const logIndex = parseRpcQuantity(rawLog.logIndex);

      logs.push({
        address,
        topics,
        data,
        ...(logIndex !== null ? { logIndex } : {}),
      });
    }

    return {
      transactionHash:
        typeof raw.transactionHash === 'string' && raw.transactionHash.trim()
          ? raw.transactionHash.trim().toLowerCase()
          : normalizedHash,
      blockNumber,
      status,
      from:
        normalizeEvmAddress(raw.from) ??
        (typeof raw.from === 'string' && raw.from.trim() ? raw.from.trim().toLowerCase() : null),
      to:
        normalizeEvmAddress(raw.to) ??
        (typeof raw.to === 'string' && raw.to.trim() ? raw.to.trim().toLowerCase() : null),
      logs,
    };
  }

  /** Queries `eth_blockNumber` with automatic endpoint failover. */
  async getLatestBlockNumber(): Promise<number> {
    const raw = await this.callRpc<unknown>('eth_blockNumber', [], { allowNullResult: false });
    const blockNumber = parseRpcQuantity(raw);
    if (blockNumber === null) {
      throw new ServiceUnavailableException('BSC RPC returned invalid eth_blockNumber result');
    }
    return blockNumber;
  }

  /** Queries `eth_getBlockByNumber` and returns the block timestamp in epoch milliseconds. */
  async getBlockTimestampMs(blockNumber: number): Promise<number> {
    if (!Number.isInteger(blockNumber) || blockNumber < 0) {
      throw new ServiceUnavailableException(`Invalid BSC block number: ${blockNumber}`);
    }
    const hexBlock = `0x${blockNumber.toString(16)}`;
    const block = await this.callRpc<RawRpcBlock | null>(
      'eth_getBlockByNumber',
      [hexBlock, false],
      { allowNullResult: false },
    );
    const timestampMs = parseRpcTimestampMs(block?.timestamp);
    if (timestampMs === null) {
      throw new ServiceUnavailableException(
        `BSC RPC returned invalid block timestamp for block ${blockNumber}`,
      );
    }
    return timestampMs;
  }

  /**
   * Decodes ERC-20 `Transfer(from, to, value)` logs targeting `receivingAddress`,
   * summing official BSC-USD (18 decimals) via BigInt + `formatUnits` + `roundDownUsdt4`
   * and collecting any non-USDT token contract addresses sent to `receivingAddress`.
   */
  decodeUsdtTransfersTo(receipt: BscTxReceipt, receivingAddress: string): BscDecodedTransfers {
    const targetTo = normalizeEvmAddress(receivingAddress);
    if (!targetTo) {
      return {
        usdtTotal: '0.0000',
        nonUsdtContracts: [],
        senderAddress: null,
      };
    }

    const usdtContract = BSC_USDT_CONTRACT.toLowerCase();
    let usdtRawTotal = 0n;
    const nonUsdtContracts = new Set<string>();
    let usdtSender: string | null = null;
    let otherSender: string | null = null;

    for (const log of receipt.logs) {
      if (
        !Array.isArray(log.topics) ||
        log.topics.length !== 3 ||
        log.topics[0]?.toLowerCase() !== ERC20_TRANSFER_TOPIC
      ) {
        continue;
      }

      let parsed: ReturnType<Interface['parseLog']>;
      try {
        parsed = ERC20_TRANSFER_INTERFACE.parseLog({
          topics: log.topics,
          data: log.data,
        });
      } catch {
        continue;
      }

      if (!parsed || parsed.name !== 'Transfer') {
        continue;
      }

      const fromAddr = String(parsed.args[0]).toLowerCase();
      const toAddr = String(parsed.args[1]).toLowerCase();
      const value = BigInt(parsed.args[2] as bigint);

      if (toAddr !== targetTo) {
        continue;
      }

      const contractAddr = log.address.trim().toLowerCase();
      if (contractAddr === usdtContract) {
        usdtRawTotal += value;
        if (!usdtSender) {
          usdtSender = fromAddr;
        }
      } else if (contractAddr) {
        nonUsdtContracts.add(contractAddr);
        if (!otherSender) {
          otherSender = fromAddr;
        }
      }
    }

    return {
      usdtTotal: roundDownUsdt4(formatUnits(usdtRawTotal, 18)),
      nonUsdtContracts: Array.from(nonUsdtContracts),
      senderAddress: usdtSender ?? otherSender,
    };
  }
}
