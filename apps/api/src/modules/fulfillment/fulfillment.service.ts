import { FulfillmentMode, OrderStatus } from '@dsdukan/shared';
import { Inject, Injectable, Logger, NotFoundException, OnModuleInit, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import { Model } from 'mongoose';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import { REDIS_CLIENT } from '../../common/redis/redis.module';
import { Package, PackageDocument } from '../catalog/schemas/package.schema';
import { Product, ProductDocument } from '../catalog/schemas/product.schema';
import { Order, OrderDocument } from '../orders/schemas/order.schema';
import { OrdersService } from '../orders/orders.service';
import { FulfillmentQueueService } from './fulfillment-queue.service';
import {
  NicknameCheckResult,
  TopupParams,
  TopupPollContext,
  TopupSubmitResult,
} from './adapters/topup-adapter.interface';
import { TopupProviderRegistryService } from './adapters/topup-provider-registry.service';
import { decomposeUcToPicks, parsePackageUnitUc } from './adapters/spark/spark-uc.util';

export const SPARK_INFLIGHT_STUCK_MS = 4 * 60 * 1000; // Wait at least 4 minutes before treating a Spark job as stuck
const ORDER_LOCK_TTL_MS = 120_000;
const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

@Injectable()
export class FulfillmentService implements OnModuleInit {
  private readonly logger = new Logger(FulfillmentService.name);
  private readonly inProcessLocks = new Set<string>();

  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
    @InjectModel(Product.name) private readonly productModel: Model<ProductDocument>,
    @InjectModel(Package.name) private readonly packageModel: Model<PackageDocument>,
    private readonly ordersService: OrdersService,
    private readonly providerRegistry: TopupProviderRegistryService,
    private readonly queue: FulfillmentQueueService,
    private readonly aesGcmService: AesGcmService,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis,
  ) {}

  async onModuleInit(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    try {
      const res = await this.productModel
        .updateOne(
          { slug: 'pubg-auto-top-up', 'apiProviderConfig.providerKey': 'pubg_mock' },
          { $set: { 'apiProviderConfig.providerKey': 'spark_pubg' } },
        )
        .exec();
      if (res.modifiedCount > 0) {
        this.logger.log('Migrated pubg-auto-top-up apiProviderConfig.providerKey from pubg_mock to spark_pubg');
      }
      const ffRes = await this.productModel
        .updateOne(
          { slug: 'free-fire-bd', 'apiProviderConfig.providerKey': 'freefire_bd_mock' },
          {
            $set: {
              'apiProviderConfig.providerKey': 'gle_shop',
              'apiProviderConfig.externalProductId': 'free-fire-bangladesh',
              'apiProviderConfig.supportsNicknameCheck': false,
            },
          },
        )
        .exec();
      if (ffRes.modifiedCount > 0) {
        this.logger.log('Migrated free-fire-bd apiProviderConfig.providerKey from freefire_bd_mock to gle_shop');
      }
    } catch (error) {
      this.logger.warn(
        `Unable to auto-migrate providerKey: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async checkProductNickname(
    product: Pick<Product, 'apiProviderConfig'>,
    customerInputs: Record<string, string>,
  ): Promise<NicknameCheckResult> {
    const config = product.apiProviderConfig;
    if (!config?.providerKey || !config.supportsNicknameCheck) {
      return { status: 'UNAVAILABLE', reason: 'Nickname check is not supported for this product' };
    }
    return this.providerRegistry.checkNickname(
      config.providerKey,
      this.toParams(product, {
        orderCode: 'nickname-check',
        customerInputs,
        packageCode: null,
      }),
    );
  }

  async processApiOrder(orderId: string): Promise<void> {
    await this.withOrderLock(orderId, async () => {
      const order = await this.orderModel.findById(orderId).exec();
      if (
        !order ||
        order.status !== OrderStatus.PROCESSING_API ||
        order.fulfillmentMode !== FulfillmentMode.AUTO_API
      ) {
        return;
      }

      // Idempotency guard: if a provider job_id was already recorded for this order,
      // NEVER call submitTopup again — resume polling the existing job instead.
      if (order.externalApiRef) {
        await this.pollApiOrderLocked(order, 1);
        return;
      }

      const { product, pkg, params } = await this.loadOrderInputs(order);
      const providerKey = product.apiProviderConfig?.providerKey;
      if (!providerKey) {
        await this.ordersService.markApiOrderFailed(
          orderId,
          'AUTO_API provider configuration is missing',
        );
        return;
      }

      let result: TopupSubmitResult;
      try {
        result = await this.providerRegistry.submitTopup(providerKey, params);
      } catch (error) {
        result = {
          status: 'AMBIGUOUS',
          reason: error instanceof Error ? error.message : String(error),
        };
      }
      await this.applyProviderResult(order, product, pkg, result, 0);
    });
  }

  async pollApiOrder(orderId: string, attempt: number): Promise<void> {
    await this.withOrderLock(orderId, async () => {
      const order = await this.orderModel.findById(orderId).exec();
      if (!order || order.status !== OrderStatus.PROCESSING_API) return;
      await this.pollApiOrderLocked(order, attempt);
    });
  }

  /**
   * Background reconciler for in-flight AUTO_API orders.
   * Waits at least 4 minutes (SPARK_INFLIGHT_STUCK_MS) before touching any
   * in-flight Spark job so normal 1-3 min risk-clear runs are never interrupted.
   */
  async reconcileStuckApiOrders(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - SPARK_INFLIGHT_STUCK_MS);
    const candidates = await this.orderModel
      .find({
        status: OrderStatus.PROCESSING_API,
        fulfillmentMode: FulfillmentMode.AUTO_API,
        createdAt: { $lte: cutoff },
      })
      .limit(25)
      .exec();

    let reconciled = 0;
    for (const order of candidates) {
      const startedAtIso = order.fulfillmentMeta?.apiJobStartedAt;
      const startedAtMs = startedAtIso ? Date.parse(startedAtIso) : order.createdAt.getTime();
      if (Number.isFinite(startedAtMs) && now.getTime() - startedAtMs < SPARK_INFLIGHT_STUCK_MS) {
        continue;
      }

      const scheduleKey = `reconcile-${Math.floor(now.getTime() / 60_000)}`;
      if (order.externalApiRef) {
        await this.queue.enqueueApiStatusPoll(
          order.id,
          this.readInteger('SPARK_MAX_POLL_ATTEMPTS', 10) + 1,
          0,
          scheduleKey,
        );
      } else {
        await this.queue.enqueueApiDispatch(order.id, scheduleKey);
      }
      reconciled += 1;
    }
    return reconciled;
  }

  async purgeExpiredCustomerInputs(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const result = await this.orderModel
      .updateMany(
        {
          status: {
            $in: [OrderStatus.COMPLETED, OrderStatus.REFUNDED, OrderStatus.REJECTED_NO_REFUND],
          },
          updatedAt: { $lte: cutoff },
          customerInputsEncrypted: { $ne: null },
          customerInputsPurgedAt: null,
        },
        { $set: { customerInputsEncrypted: null, customerInputsPurgedAt: now } },
      )
      .exec();
    return result.modifiedCount;
  }

  private async pollApiOrderLocked(order: OrderDocument, attempt: number): Promise<void> {
    const [product, pkg] = await Promise.all([
      this.productModel.findById(order.productId).exec(),
      this.packageModel.findById(order.packageId).exec(),
    ]);
    if (!product || !pkg || !product.apiProviderConfig?.providerKey) {
      await this.ordersService.markApiOrderFailed(
        order.id,
        'AUTO_API provider configuration is missing',
      );
      return;
    }

    const pollContext = this.buildPollContext(order, pkg);
    let result: TopupSubmitResult;
    try {
      result = await this.providerRegistry.pollStatus(
        product.apiProviderConfig.providerKey,
        order.orderCode,
        pollContext,
      );
    } catch (error) {
      result = {
        status: 'AMBIGUOUS',
        reason: error instanceof Error ? error.message : String(error),
      };
    }
    await this.applyProviderResult(order, product, pkg, result, attempt);
  }

  private buildPollContext(order: OrderDocument, pkg: PackageDocument): TopupPollContext {
    const meta = order.fulfillmentMeta;
    let targetUc = meta?.targetUc;
    let expectedCodes = meta?.expectedCodes;

    if (!targetUc || !expectedCodes) {
      const unitUc = parsePackageUnitUc(pkg.apiPackageCode, pkg.name);
      if (unitUc) {
        const totalUc = unitUc * Math.max(1, order.quantity);
        const decomposed = decomposeUcToPicks(totalUc);
        targetUc = targetUc ?? totalUc;
        if (decomposed.ok) {
          expectedCodes = expectedCodes ?? decomposed.totalCodes;
        }
      }
    }

    return {
      externalApiRef: order.externalApiRef ?? meta?.sparkJobId ?? null,
      ...(targetUc ? { targetUc } : {}),
      ...(expectedCodes ? { expectedCodes } : {}),
      waitSeconds: this.readInteger('SPARK_POLL_WAIT_SECONDS', 25),
    };
  }

  private async loadOrderInputs(
    order: OrderDocument,
  ): Promise<{ product: ProductDocument; pkg: PackageDocument; params: TopupParams }> {
    const [product, pkg] = await Promise.all([
      this.productModel.findById(order.productId).exec(),
      this.packageModel.findById(order.packageId).exec(),
    ]);
    if (!product || !pkg) throw new NotFoundException('Order product or package not found');
    const customerInputs: Record<string, string> = { ...(order.customerInputsPlain ?? {}) };
    if (order.customerInputsEncrypted) {
      Object.assign(
        customerInputs,
        JSON.parse(this.aesGcmService.decrypt(order.customerInputsEncrypted)) as Record<
          string,
          string
        >,
      );
    }
    return {
      product,
      pkg,
      params: this.toParams(product, {
        orderCode: order.orderCode,
        packageCode: pkg.apiPackageCode,
        packageName: pkg.name,
        quantity: order.quantity,
        externalApiRef: order.externalApiRef ?? null,
        customerInputs,
      }),
    };
  }

  private toParams(
    product: Pick<Product, 'apiProviderConfig'>,
    input: {
      orderCode: string;
      packageCode: string | null;
      packageName?: string | null;
      quantity?: number;
      externalApiRef?: string | null;
      customerInputs: Record<string, string>;
    },
  ): TopupParams {
    const entries = Object.entries(input.customerInputs);
    const serverEntry =
      entries.find(([key]) => /^(zone_id|server|server_id|zone)$/i.test(key.trim())) ??
      entries.find(([key]) => /zone|server/i.test(key.trim()));
    const playerEntry =
      entries.find(([key]) => /^(user_id|player_uid|player_id|uid|account_id)$/i.test(key.trim())) ??
      entries.find(
        ([key]) =>
          key !== serverEntry?.[0] && /player|account|uid|user_id|id/i.test(key),
      );
    const playerId = playerEntry?.[1]?.trim() ?? Object.values(input.customerInputs)[0]?.trim() ?? '';
    const server = serverEntry?.[1]?.trim() || undefined;
    return {
      orderCode: input.orderCode,
      playerId,
      ...(server ? { server } : {}),
      customerInputs: input.customerInputs,
      externalProductId: product.apiProviderConfig?.externalProductId ?? '',
      packageCode: input.packageCode,
      ...(input.packageName ? { packageName: input.packageName } : {}),
      ...(input.quantity ? { quantity: input.quantity } : {}),
      ...(input.externalApiRef ? { externalApiRef: input.externalApiRef } : {}),
      ...(product.apiProviderConfig?.region ? { region: product.apiProviderConfig.region } : {}),
    };
  }

  private async applyProviderResult(
    order: OrderDocument,
    product: ProductDocument,
    _pkg: PackageDocument,
    result: TopupSubmitResult,
    attempt: number,
  ): Promise<void> {
    const providerKey = product.apiProviderConfig?.providerKey;

    if (result.status === 'SUCCESS') {
      await this.ordersService.completeOrderAtomically({
        orderId: order.id,
        actor: 'system:auto_api',
        deliveryData: result.deliveredNote ? [result.deliveredNote] : undefined,
        externalApiRef: result.externalApiRef,
        fulfillmentMeta: {
          ...(providerKey ? { providerKey } : {}),
          sparkJobId: result.externalApiRef,
          ...(result.midasbuyOrderNumbers?.length
            ? { midasbuyOrderNumbers: result.midasbuyOrderNumbers }
            : {}),
          ...(result.characName ? { characName: result.characName } : {}),
          ...(result.creditedUc !== undefined ? { creditedUc: result.creditedUc, remainingUc: 0 } : {}),
        },
        note: `AUTO_API completed (${result.externalApiRef})`,
      });
      return;
    }

    if (result.status === 'PARTIAL_MANUAL') {
      await this.ordersService.escalateApiOrderToAdmin(order.id, {
        reason: result.reason,
        externalApiRef: result.externalApiRef,
        fulfillmentMeta: {
          ...(providerKey ? { providerKey } : {}),
          sparkJobId: result.externalApiRef,
          targetUc: result.targetUc,
          creditedUc: result.creditedUc,
          remainingUc: result.remainingUc,
          midasbuyOrderNumbers: result.midasbuyOrderNumbers,
          ...(result.characName ? { characName: result.characName } : {}),
          ...(result.errorCodes?.length ? { errorCodes: result.errorCodes } : {}),
        },
      });
      return;
    }

    if (result.status === 'FALLBACK_MANUAL') {
      await this.ordersService.escalateApiOrderToAdmin(order.id, {
        reason: result.reason,
        externalApiRef: result.externalApiRef,
        fulfillmentMeta: {
          ...(providerKey ? { providerKey } : {}),
          ...(result.externalApiRef ? { sparkJobId: result.externalApiRef } : {}),
          ...(result.errorCodes?.length ? { errorCodes: result.errorCodes } : {}),
        },
      });
      return;
    }

    if (result.status === 'PENDING_JOB') {
      const isGle = providerKey === 'gle_shop';
      const pollDelayMs = isGle ? 5_000 : 1_500;
      if (attempt === 0) {
        await this.ordersService.recordApiJobStarted(order.id, result.externalApiRef, {
          ...(providerKey ? { providerKey } : {}),
          ...(result.meta ?? {}),
          sparkJobId: result.externalApiRef,
          apiJobStartedAt: new Date().toISOString(),
        });
        await this.queue.enqueueApiStatusPoll(order.id, 1, isGle ? 3_000 : 1_000);
        return;
      }

      const maxPolls = this.readInteger('SPARK_MAX_POLL_ATTEMPTS', 10);
      const startedAtIso = order.fulfillmentMeta?.apiJobStartedAt;
      const startedAtMs = startedAtIso ? Date.parse(startedAtIso) : order.createdAt.getTime();
      const elapsedMs = Number.isFinite(startedAtMs) ? Date.now() - startedAtMs : 0;

      // Never treat an in-flight API job as stuck until BOTH poll budget is reached AND >= 4 min elapsed
      if (attempt >= maxPolls && elapsedMs >= SPARK_INFLIGHT_STUCK_MS) {
        const providerLabel = isGle ? 'GLE Shop' : 'Spark';
        await this.ordersService.escalateApiOrderToAdmin(order.id, {
          reason: `${providerLabel} order ${result.externalApiRef} remained pending after ${Math.round(elapsedMs / 1000)}s (${attempt} checks): ${result.reason ?? 'still pending'}`,
          externalApiRef: result.externalApiRef,
          fulfillmentMeta: {
            ...(providerKey ? { providerKey } : {}),
            sparkJobId: result.externalApiRef,
          },
        });
        return;
      }

      await this.queue.enqueueApiStatusPoll(order.id, attempt + 1, pollDelayMs);
      return;
    }

    if (result.status === 'REJECTED') {
      if (product.autoRefundOnApiReject) {
        await this.ordersService.autoRefundApiOrder(order.id, result.reason);
      } else {
        await this.ordersService.markApiOrderFailed(order.id, result.reason);
      }
      return;
    }

    const maxPolls = this.readInteger('AUTO_API_MAX_POLLS', 6);
    if (attempt >= maxPolls) {
      await this.ordersService.markApiOrderFailed(
        order.id,
        `Provider result remains uncertain after ${attempt} checks: ${result.reason}`,
      );
      return;
    }
    await this.queue.enqueueApiStatusPoll(
      order.id,
      attempt + 1,
      this.readInteger('AUTO_API_POLL_DELAY_MS', 10_000),
    );
  }

  private async withOrderLock<T>(orderId: string, fn: () => Promise<T>): Promise<T | undefined> {
    const lockKey = `lock:fulfillment:api:${orderId}`;
    if (this.redis) {
      const token = randomUUID();
      const acquired = await this.redis.set(lockKey, token, 'PX', ORDER_LOCK_TTL_MS, 'NX');
      if (!acquired) {
        this.logger.warn(`Skipping duplicate concurrent AUTO_API execution for order=${orderId}`);
        return undefined;
      }
      try {
        return await fn();
      } finally {
        await this.redis.eval(RELEASE_LOCK_LUA, 1, lockKey, token).catch(() => undefined);
      }
    }

    if (this.inProcessLocks.has(lockKey)) {
      this.logger.warn(`Skipping duplicate concurrent AUTO_API execution for order=${orderId}`);
      return undefined;
    }
    this.inProcessLocks.add(lockKey);
    try {
      return await fn();
    } finally {
      this.inProcessLocks.delete(lockKey);
    }
  }

  private readInteger(key: string, fallback: number): number {
    const value = Number(process.env[key]);
    return Number.isFinite(value) && value > 0 ? Math.trunc(value) : fallback;
  }
}
