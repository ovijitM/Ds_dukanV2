import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { InjectConnection } from '@nestjs/mongoose';
import Redis from 'ioredis';
import { Connection } from 'mongoose';
import { REDIS_CLIENT } from '../../common/redis/redis.module';
import { CustomerBotService } from '../bots/customer-bot/customer-bot.service';
import { OrderBotRegistryService } from '../bots/order-bots/order-bot-registry.service';
import { GleShopApiClient } from '../fulfillment/adapters/gle-shop/gle-shop-api.client';
import { SparkApiClient } from '../fulfillment/adapters/spark/spark-api.client';
import { TopupProviderRegistryService } from '../fulfillment/adapters/topup-provider-registry.service';
import { WorkerHeartbeatService } from '../observability/worker-heartbeat.service';
import { BscRpcClient } from '../payments/clients/bsc-rpc.client';
import { SystemSettingsView } from './settings.service';

export type IntegrationHealthState =
  | 'CONNECTED'
  | 'CONFIGURED'
  | 'DEGRADED'
  | 'ERROR'
  | 'NOT_CONFIGURED';

export type IntegrationCategory = 'infrastructure' | 'bots' | 'payments' | 'apis';

export interface IntegrationStatusItem {
  id: string;
  name: string;
  category: IntegrationCategory;
  status: IntegrationHealthState;
  summary: string;
  details: string[];
  latencyMs: number | null;
}

export interface IntegrationsStatusSnapshot {
  checkedAt: string;
  items: IntegrationStatusItem[];
}

export interface SparkDiagnosticsSnapshot {
  configured: boolean;
  reachable: boolean;
  baseUrl: string;
  checkedAt: string;
  latencyMs: number | null;
  error: string | null;
  account: {
    usdtBalance: string | null;
    apiAccess: string | null;
    hasApiSubscription: boolean;
  } | null;
  quota: {
    dailyLimitCombined: number;
    usageToday: number;
    dailyLeftSubscription: number;
    trialRemaining: number;
    totalRequestsLeftApprox: number;
  } | null;
  stock: {
    byDenominationUc: Record<string, number>;
    denominations: number[];
  } | null;
}

export interface GleShopDiagnosticsSnapshot {
  configured: boolean;
  reachable: boolean;
  baseUrl: string;
  checkedAt: string;
  latencyMs: number | null;
  error: string | null;
  merchant: {
    id: number;
    name: string;
    storeName: string | null;
    level: string | null;
    status: string | null;
  } | null;
  balanceUsd: number | null;
  formattedBalance: string | null;
  ipWhitelistActive: boolean | null;
  clientIp: string | null;
}

@Injectable()
export class IntegrationsStatusService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly configService: ConfigService,
    private readonly moduleRef: ModuleRef,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis,
  ) {}

  private resolveOptional<T>(token: new (...args: never[]) => T): T | undefined {
    try {
      return this.moduleRef.get(token, { strict: false });
    } catch {
      return undefined;
    }
  }

  private envTrim(key: string): string {
    return (this.configService.get<string>(key) ?? '').trim();
  }

  async collect(settings: SystemSettingsView): Promise<IntegrationsStatusSnapshot> {
    const [mongoCard, redisCard, workerCard, orderBotsCard, bscCard] = await Promise.all([
      this.checkMongo(),
      this.checkRedis(),
      this.checkWorker(),
      this.checkOrderBots(),
      this.checkBscRpc(settings),
    ]);

    const items: IntegrationStatusItem[] = [
      mongoCard,
      redisCard,
      workerCard,
      this.checkCustomerBot(),
      orderBotsCard,
      bscCard,
      this.checkBinancePay(settings),
      this.checkBybitPay(settings),
      this.checkTopupProviders(),
      this.checkObservability(settings),
    ];

    return {
      checkedAt: new Date().toISOString(),
      items,
    };
  }

  /** Queries Spark GET /v1/me, /v1/quota, and /v1/stock/summary in parallel (0 quota cost). */
  async collectSparkDiagnostics(): Promise<SparkDiagnosticsSnapshot> {
    const checkedAt = new Date().toISOString();
    const sparkClient = this.resolveOptional(SparkApiClient);
    const baseUrl = sparkClient?.getBaseUrl() ?? (this.envTrim('SPARK_API_URL') || 'https://api.pubgredeemerbot.com');
    const configured = sparkClient ? sparkClient.isConfigured() : Boolean(this.envTrim('SPARK_API_KEY'));

    if (!configured || !sparkClient) {
      return {
        configured: false,
        reachable: false,
        baseUrl,
        checkedAt,
        latencyMs: null,
        error: 'SPARK_API_KEY is not configured in server environment',
        account: null,
        quota: null,
        stock: null,
      };
    }

    const start = Date.now();
    try {
      const [me, quota, stock] = await Promise.all([
        sparkClient.getMe(),
        sparkClient.getQuota(),
        sparkClient.getStockSummary(),
      ]);

      const rawBalance = me.usdt_balance ?? me.balance;
      const usdtBalance =
        rawBalance !== undefined && rawBalance !== null && String(rawBalance).trim() !== ''
          ? String(rawBalance)
          : null;

      const byDenominationUc: Record<string, number> = {};
      for (const [denom, count] of Object.entries(stock.by_denomination_uc ?? {})) {
        const parsed = Number(count);
        byDenominationUc[String(denom)] = Number.isFinite(parsed) ? parsed : 0;
      }
      const denominations = Array.isArray(stock.denominations)
        ? stock.denominations.map((d) => Number(d)).filter((d) => Number.isFinite(d))
        : Object.keys(byDenominationUc)
            .map((d) => Number(d))
            .filter((d) => Number.isFinite(d))
            .sort((a, b) => a - b);

      return {
        configured: true,
        reachable: true,
        baseUrl,
        checkedAt,
        latencyMs: Date.now() - start,
        error: null,
        account: {
          usdtBalance,
          apiAccess: typeof me.api_access === 'string' ? me.api_access : null,
          hasApiSubscription: Boolean(me.has_api_subscription),
        },
        quota: {
          dailyLimitCombined: Number(quota.daily_limit_combined ?? 0) || 0,
          usageToday: Number(quota.usage_today ?? 0) || 0,
          dailyLeftSubscription: Number(quota.daily_left_subscription ?? 0) || 0,
          trialRemaining: Number(quota.trial_remaining ?? 0) || 0,
          totalRequestsLeftApprox: Number(quota.total_requests_left_approx ?? 0) || 0,
        },
        stock: {
          byDenominationUc,
          denominations,
        },
      };
    } catch (error) {
      return {
        configured: true,
        reachable: false,
        baseUrl,
        checkedAt,
        latencyMs: Date.now() - start,
        error: error instanceof Error ? error.message.slice(0, 200) : 'Spark API unreachable',
        account: null,
        quota: null,
        stock: null,
      };
    }
  }

  private async checkMongo(): Promise<IntegrationStatusItem> {
    const start = Date.now();
    try {
      const db = this.connection.db;
      if (!db) {
        return {
          id: 'mongodb',
          name: 'MongoDB Replica Set',
          category: 'infrastructure',
          status: 'ERROR',
          summary: 'Database handle unavailable',
          details: ['Check MONGODB_URI and replica set status'],
          latencyMs: null,
        };
      }
      const hello = await db.admin().command({ hello: 1 });
      const latencyMs = Date.now() - start;
      const setName = typeof hello.setName === 'string' && hello.setName ? hello.setName : null;
      const isPrimary = Boolean(hello.isWritablePrimary || hello.ismaster);
      if (!setName) {
        return {
          id: 'mongodb',
          name: 'MongoDB Replica Set',
          category: 'infrastructure',
          status: 'DEGRADED',
          summary: 'Connected without replica set (ACID transactions disabled)',
          details: [`DB: ${db.databaseName}`, 'Configure rs0 replica set'],
          latencyMs,
        };
      }
      return {
        id: 'mongodb',
        name: 'MongoDB Replica Set',
        category: 'infrastructure',
        status: 'CONNECTED',
        summary: `Replica set "${setName}" online`,
        details: [
          `Database: ${db.databaseName}`,
          isPrimary ? 'Role: Primary (writable)' : 'Role: Secondary',
        ],
        latencyMs,
      };
    } catch (err) {
      return {
        id: 'mongodb',
        name: 'MongoDB Replica Set',
        category: 'infrastructure',
        status: 'ERROR',
        summary: 'Unable to reach MongoDB',
        details: [err instanceof Error ? err.message.slice(0, 120) : 'Connection failed'],
        latencyMs: Date.now() - start,
      };
    }
  }

  private async checkRedis(): Promise<IntegrationStatusItem> {
    if (!this.redis) {
      return {
        id: 'redis',
        name: 'Redis Cache & Queues',
        category: 'infrastructure',
        status: 'NOT_CONFIGURED',
        summary: 'Redis client not attached',
        details: ['Configure REDIS_URL'],
        latencyMs: null,
      };
    }
    const start = Date.now();
    try {
      const pong = await this.redis.ping();
      const latencyMs = Date.now() - start;
      return {
        id: 'redis',
        name: 'Redis Cache & Queues',
        category: 'infrastructure',
        status: pong === 'PONG' ? 'CONNECTED' : 'ERROR',
        summary: pong === 'PONG' ? 'PING/PONG healthy' : `Unexpected response: ${pong}`,
        details: ['BullMQ queues, Bot FSM sessions & Order Bot Pub/Sub'],
        latencyMs,
      };
    } catch (err) {
      return {
        id: 'redis',
        name: 'Redis Cache & Queues',
        category: 'infrastructure',
        status: 'ERROR',
        summary: 'Redis unreachable',
        details: [err instanceof Error ? err.message.slice(0, 120) : 'Ping failed'],
        latencyMs: Date.now() - start,
      };
    }
  }

  private async checkWorker(): Promise<IntegrationStatusItem> {
    const heartbeat = this.resolveOptional(WorkerHeartbeatService);
    if (!heartbeat) {
      return {
        id: 'worker',
        name: 'Background Worker',
        category: 'infrastructure',
        status: 'NOT_CONFIGURED',
        summary: 'Heartbeat monitor unavailable',
        details: ['Run worker process for queues & polling'],
        latencyMs: null,
      };
    }
    try {
      const hb = await heartbeat.getStatus();
      if (hb.status === 'ok') {
        return {
          id: 'worker',
          name: 'Background Worker',
          category: 'infrastructure',
          status: 'CONNECTED',
          summary: 'Worker heartbeat alive',
          details: [
            hb.lastSeenAt ? `Last beat: ${new Date(hb.lastSeenAt).toLocaleTimeString()}` : 'Active',
            'Payments, Fulfillment & Notification queues',
          ],
          latencyMs: null,
        };
      }
      return {
        id: 'worker',
        name: 'Background Worker',
        category: 'infrastructure',
        status: hb.status === 'stale' ? 'DEGRADED' : 'NOT_CONFIGURED',
        summary: hb.status === 'stale' ? 'Worker heartbeat stale' : 'Worker not running yet',
        details: [
          hb.lastSeenAt
            ? `Last seen: ${new Date(hb.lastSeenAt).toLocaleString()}`
            : 'Start worker with pnpm dev:worker or Docker worker service',
        ],
        latencyMs: null,
      };
    } catch {
      return {
        id: 'worker',
        name: 'Background Worker',
        category: 'infrastructure',
        status: 'ERROR',
        summary: 'Failed to read worker heartbeat',
        details: ['Check Redis connectivity'],
        latencyMs: null,
      };
    }
  }

  private checkCustomerBot(): IntegrationStatusItem {
    const hasToken = Boolean(this.envTrim('CUSTOMER_BOT_TOKEN'));
    const mode = (this.envTrim('BOT_MODE') || 'polling').toLowerCase();
    const hasWebhookUrl = Boolean(this.envTrim('CUSTOMER_BOT_WEBHOOK_URL'));
    const hasWebhookSecret = Boolean(this.envTrim('CUSTOMER_BOT_WEBHOOK_SECRET'));
    const botService = this.resolveOptional(CustomerBotService);
    const bot = botService?.getBot() ?? null;
    const initialized = Boolean(bot);
    const username = bot?.isInited() ? `@${bot.botInfo.username}` : null;

    if (!hasToken) {
      return {
        id: 'customer_bot',
        name: 'Main Customer Bot',
        category: 'bots',
        status: 'NOT_CONFIGURED',
        summary: 'CUSTOMER_BOT_TOKEN is not set',
        details: ['Add token in .env to enable storefront bot'],
        latencyMs: null,
      };
    }

    const webhookIncomplete = mode === 'webhook' && (!hasWebhookUrl || !hasWebhookSecret);
    const status: IntegrationHealthState =
      initialized && !webhookIncomplete ? 'CONNECTED' : 'DEGRADED';

    return {
      id: 'customer_bot',
      name: 'Main Customer Bot',
      category: 'bots',
      status,
      summary: webhookIncomplete
        ? 'Webhook mode missing URL or secret'
        : initialized
          ? `Online${username ? ` (${username})` : ''}`
          : 'Token configured but runtime not initialized',
      details: [
        `Mode: ${mode.toUpperCase()}`,
        mode === 'webhook'
          ? `Webhook secret: ${hasWebhookSecret ? 'Set' : 'Missing'}`
          : 'Long polling active',
      ],
      latencyMs: null,
    };
  }

  private async checkOrderBots(): Promise<IntegrationStatusItem> {
    const registry = this.resolveOptional(OrderBotRegistryService);
    if (!registry) {
      return {
        id: 'order_bots',
        name: 'Group Order Bots',
        category: 'bots',
        status: 'NOT_CONFIGURED',
        summary: 'Order Bot registry unavailable',
        details: ['Manage Order Bots under /fulfillment-groups'],
        latencyMs: null,
      };
    }
    try {
      const counts = await registry.getHealthCounts();
      if (counts.total === 0) {
        return {
          id: 'order_bots',
          name: 'Group Order Bots',
          category: 'bots',
          status: 'NOT_CONFIGURED',
          summary: 'No Order Bots registered yet',
          details: ['Add Order Bots in Order Bots & Routing'],
          latencyMs: null,
        };
      }
      const status: IntegrationHealthState =
        counts.webhookError > 0
          ? 'DEGRADED'
          : counts.active > 0
            ? 'CONNECTED'
            : 'DEGRADED';
      return {
        id: 'order_bots',
        name: 'Group Order Bots',
        category: 'bots',
        status,
        summary: `${counts.active} of ${counts.total} active`,
        details: [
          counts.webhookError > 0
            ? `${counts.webhookError} bot(s) reporting webhook errors`
            : 'All registered bots healthy',
          'Synced across API & Worker via Redis Pub/Sub',
        ],
        latencyMs: null,
      };
    } catch {
      return {
        id: 'order_bots',
        name: 'Group Order Bots',
        category: 'bots',
        status: 'ERROR',
        summary: 'Unable to query Order Bots',
        details: ['Check database connectivity'],
        latencyMs: null,
      };
    }
  }

  private async checkBscRpc(settings: SystemSettingsView): Promise<IntegrationStatusItem> {
    const bscClient = this.resolveOptional(BscRpcClient);
    const endpoints = bscClient?.getEndpoints() ?? [];
    const hasAddress = /^0x[a-fA-F0-9]{40}$/.test(settings.bep20ReceivingAddress.trim());

    if (endpoints.length === 0 && !hasAddress) {
      return {
        id: 'bsc_rpc',
        name: 'BSC / BEP-20 On-Chain RPC',
        category: 'payments',
        status: 'NOT_CONFIGURED',
        summary: 'RPC endpoints and receiving wallet not set',
        details: ['Set BEP-20 address below & BSC_RPC_PRIMARY_URL in .env'],
        latencyMs: null,
      };
    }

    if (endpoints.length === 0 || !hasAddress) {
      return {
        id: 'bsc_rpc',
        name: 'BSC / BEP-20 On-Chain RPC',
        category: 'payments',
        status: 'DEGRADED',
        summary: !hasAddress ? 'Receiving wallet address missing' : 'No BSC RPC URL configured',
        details: [
          `RPC endpoints: ${endpoints.length}`,
          `Receiving wallet: ${hasAddress ? 'Configured' : 'Not set in Settings'}`,
        ],
        latencyMs: null,
      };
    }

    if (this.envTrim('NODE_ENV') === 'test') {
      return {
        id: 'bsc_rpc',
        name: 'BSC / BEP-20 On-Chain RPC',
        category: 'payments',
        status: 'CONFIGURED',
        summary: `${endpoints.length} RPC endpoint(s) configured`,
        details: ['Direct on-chain BSC-USD verification (15 confs)', 'Receiving wallet configured'],
        latencyMs: null,
      };
    }

    const start = Date.now();
    try {
      const latestBlock = await bscClient!.getLatestBlockNumber();
      const latencyMs = Date.now() - start;
      return {
        id: 'bsc_rpc',
        name: 'BSC / BEP-20 On-Chain RPC',
        category: 'payments',
        status: 'CONNECTED',
        summary: `Block #${latestBlock.toLocaleString()} synced`,
        details: [
          `${endpoints.length} RPC endpoint(s) with failover`,
          'Official BSC-USD contract enforced (fake USDT blocked)',
        ],
        latencyMs,
      };
    } catch (err) {
      return {
        id: 'bsc_rpc',
        name: 'BSC / BEP-20 On-Chain RPC',
        category: 'payments',
        status: 'ERROR',
        summary: 'All BSC RPC endpoints failed',
        details: [err instanceof Error ? err.message.slice(0, 120) : 'RPC unreachable'],
        latencyMs: Date.now() - start,
      };
    }
  }

  private checkBinancePay(settings: SystemSettingsView): IntegrationStatusItem {
    const hasKey = Boolean(this.envTrim('BINANCE_API_KEY'));
    const hasSecret = Boolean(this.envTrim('BINANCE_API_SECRET'));
    const hasPayId = Boolean(settings.binancePayId.trim());

    if (!hasKey && !hasSecret && !hasPayId) {
      return {
        id: 'binance_pay',
        name: 'Binance Pay (Read-Only API)',
        category: 'payments',
        status: 'NOT_CONFIGURED',
        summary: 'Optional gateway disabled',
        details: ['Set BINANCE_API_KEY/SECRET and Binance Pay ID to enable'],
        latencyMs: null,
      };
    }

    const ready = hasKey && hasSecret && hasPayId;
    return {
      id: 'binance_pay',
      name: 'Binance Pay (Read-Only API)',
      category: 'payments',
      status: ready ? 'CONFIGURED' : 'DEGRADED',
      summary: ready ? 'Credentials & Pay ID configured' : 'Partial configuration detected',
      details: [
        `API Key & Secret: ${hasKey && hasSecret ? 'Set in env' : 'Missing'}`,
        `Binance Pay ID: ${hasPayId ? 'Set in settings' : 'Missing'}`,
      ],
      latencyMs: null,
    };
  }

  private checkBybitPay(settings: SystemSettingsView): IntegrationStatusItem {
    const hasKey = Boolean(this.envTrim('BYBIT_API_KEY'));
    const hasSecret = Boolean(this.envTrim('BYBIT_API_SECRET'));
    const hasUid = Boolean(settings.bybitUid.trim());

    if (!hasKey && !hasSecret && !hasUid) {
      return {
        id: 'bybit_pay',
        name: 'Bybit Pay (Read-Only V5 API)',
        category: 'payments',
        status: 'NOT_CONFIGURED',
        summary: 'Optional gateway disabled',
        details: ['Set BYBIT_API_KEY/SECRET and Bybit UID to enable'],
        latencyMs: null,
      };
    }

    const ready = hasKey && hasSecret && hasUid;
    return {
      id: 'bybit_pay',
      name: 'Bybit Pay (Read-Only V5 API)',
      category: 'payments',
      status: ready ? 'CONFIGURED' : 'DEGRADED',
      summary: ready ? 'Credentials & UID configured' : 'Partial configuration detected',
      details: [
        `API Key & Secret: ${hasKey && hasSecret ? 'Set in env' : 'Missing'}`,
        `Bybit UID: ${hasUid ? 'Set in settings' : 'Missing'}`,
      ],
      latencyMs: null,
    };
  }

  async collectGleShopDiagnostics(): Promise<GleShopDiagnosticsSnapshot> {
    const checkedAt = new Date().toISOString();
    const client = this.resolveOptional(GleShopApiClient);
    const baseUrl =
      client?.getBaseUrl() ??
      (this.envTrim('GLE_SHOP_API_URL') || 'https://reseller.gle-shop.com');
    const configured = client?.isConfigured() ?? Boolean(this.envTrim('GLE_SHOP_API_KEY'));

    if (!client || !configured) {
      return {
        configured: false,
        reachable: false,
        baseUrl,
        checkedAt,
        latencyMs: null,
        error: 'GLE_SHOP_API_KEY is not configured in server environment',
        merchant: null,
        balanceUsd: null,
        formattedBalance: null,
        ipWhitelistActive: null,
        clientIp: null,
      };
    }

    const start = Date.now();
    try {
      const bal = await client.getBalance();
      return {
        configured: true,
        reachable: true,
        baseUrl,
        checkedAt,
        latencyMs: Date.now() - start,
        error: null,
        merchant: bal.merchant
          ? {
              id: bal.merchant.id,
              name: bal.merchant.name,
              storeName: bal.merchant.storeName ?? null,
              level: bal.merchant.level ?? null,
              status: bal.merchant.status ?? null,
            }
          : null,
        balanceUsd: typeof bal.balance === 'number' ? bal.balance : null,
        formattedBalance: bal.formattedBalance ?? null,
        ipWhitelistActive:
          typeof bal.ipWhitelistActive === 'boolean' ? bal.ipWhitelistActive : null,
        clientIp: bal.clientIp ?? null,
      };
    } catch (error) {
      return {
        configured: true,
        reachable: false,
        baseUrl,
        checkedAt,
        latencyMs: Date.now() - start,
        error: error instanceof Error ? error.message : String(error),
        merchant: null,
        balanceUsd: null,
        formattedBalance: null,
        ipWhitelistActive: null,
        clientIp: null,
      };
    }
  }

  private checkTopupProviders(): IntegrationStatusItem {
    const registry = this.resolveOptional(TopupProviderRegistryService);
    const keys = registry?.listProviderKeys() ?? [];
    if (keys.length === 0) {
      return {
        id: 'topup_providers',
        name: 'Auto Top-Up API Providers',
        category: 'apis',
        status: 'NOT_CONFIGURED',
        summary: 'No AUTO_API adapters registered',
        details: ['Register top-up provider adapters in FulfillmentModule'],
        latencyMs: null,
      };
    }
    const allMock = keys.every((k) => k.includes('mock'));
    const hasSparkKey = Boolean(this.envTrim('SPARK_API_KEY'));
    const hasSparkAdapter = keys.includes('spark_pubg');
    const hasGleKey = Boolean(this.envTrim('GLE_SHOP_API_KEY'));
    const hasGleAdapter = keys.includes('gle_shop');

    const liveLabels: string[] = [];
    if (hasSparkAdapter && hasSparkKey) liveLabels.push('Spark Live');
    if (hasGleAdapter && hasGleKey) liveLabels.push('GLE Shop Live');

    const sparkNote = hasSparkAdapter
      ? `Spark PUBG: ${hasSparkKey ? 'API key configured' : 'SPARK_API_KEY missing (Admin fallback active)'}`
      : 'Spark PUBG: Not registered';
    const gleNote = hasGleAdapter
      ? `GLE Shop (FF & MLBB): ${hasGleKey ? 'API key configured' : 'GLE_SHOP_API_KEY missing (Admin fallback active)'}`
      : 'GLE Shop: Not registered';

    const missingLiveKey =
      (hasSparkAdapter && !hasSparkKey) || (hasGleAdapter && !hasGleKey);

    return {
      id: 'topup_providers',
      name: 'Auto Top-Up API Providers',
      category: 'apis',
      status: missingLiveKey ? 'DEGRADED' : 'CONFIGURED',
      summary: `${keys.length} adapter(s) loaded${allMock ? ' (Sandbox/Mock)' : liveLabels.length ? ` (${liveLabels.join(' · ')})` : ''}`,
      details: [`Providers: ${keys.join(', ')}`, sparkNote, gleNote],
      latencyMs: null,
    };
  }

  private checkObservability(settings: SystemSettingsView): IntegrationStatusItem {
    const hasSentry = Boolean(this.envTrim('SENTRY_DSN'));
    const hasSupportGroup = Boolean(settings.staffSupportGroupChatId?.trim());
    const hasOpsGroup = Boolean(settings.opsAlertChatId?.trim());
    const enabledCount = [hasSentry, hasSupportGroup, hasOpsGroup].filter(Boolean).length;

    return {
      id: 'observability',
      name: 'Alerts & Error Monitoring',
      category: 'apis',
      status:
        enabledCount === 3 ? 'CONFIGURED' : enabledCount > 0 ? 'DEGRADED' : 'NOT_CONFIGURED',
      summary:
        enabledCount === 0
          ? 'No alert channels configured'
          : `${enabledCount}/3 monitoring channels active`,
      details: [
        `Sentry DSN: ${hasSentry ? 'Configured' : 'Not set'}`,
        `Support Group: ${hasSupportGroup ? 'Configured' : 'Not set'} · Ops Group: ${hasOpsGroup ? 'Configured' : 'Not set'}`,
      ],
      latencyMs: null,
    };
  }
}
