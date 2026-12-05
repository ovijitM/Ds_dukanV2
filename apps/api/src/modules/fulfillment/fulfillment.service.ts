import { FulfillmentMode, OrderStatus } from '@dsdukan/shared';
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import { Package, PackageDocument } from '../catalog/schemas/package.schema';
import { Product, ProductDocument } from '../catalog/schemas/product.schema';
import { Order, OrderDocument } from '../orders/schemas/order.schema';
import { OrdersService } from '../orders/orders.service';
import { FulfillmentQueueService } from './fulfillment-queue.service';
import {
  NicknameCheckResult,
  TopupParams,
  TopupSubmitResult,
} from './adapters/topup-adapter.interface';
import { TopupProviderRegistryService } from './adapters/topup-provider-registry.service';

@Injectable()
export class FulfillmentService {
  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
    @InjectModel(Product.name) private readonly productModel: Model<ProductDocument>,
    @InjectModel(Package.name) private readonly packageModel: Model<PackageDocument>,
    private readonly ordersService: OrdersService,
    private readonly providerRegistry: TopupProviderRegistryService,
    private readonly queue: FulfillmentQueueService,
    private readonly aesGcmService: AesGcmService,
  ) {}

  async checkProductNickname(product: Pick<Product, 'apiProviderConfig'>, customerInputs: Record<string, string>): Promise<NicknameCheckResult> {
    const config = product.apiProviderConfig;
    if (!config?.providerKey || !config.supportsNicknameCheck) {
      return { status: 'UNAVAILABLE', reason: 'Nickname check is not supported for this product' };
    }
    return this.providerRegistry.checkNickname(config.providerKey, this.toParams(product, {
      orderCode: 'nickname-check',
      customerInputs,
      packageCode: null,
    }));
  }

  async processApiOrder(orderId: string): Promise<void> {
    const order = await this.orderModel.findById(orderId).exec();
    if (!order || order.status !== OrderStatus.PROCESSING_API || order.fulfillmentMode !== FulfillmentMode.AUTO_API) return;
    const { product, pkg, params } = await this.loadOrderInputs(order);
    const providerKey = product.apiProviderConfig?.providerKey;
    if (!providerKey) {
      await this.ordersService.markApiOrderFailed(orderId, 'AUTO_API provider configuration is missing');
      return;
    }
    let result: TopupSubmitResult;
    try {
      result = await this.providerRegistry.submitTopup(providerKey, params);
    } catch (error) {
      result = { status: 'AMBIGUOUS', reason: error instanceof Error ? error.message : String(error) };
    }
    await this.applyProviderResult(order, product, pkg, result, 0);
  }

  async pollApiOrder(orderId: string, attempt: number): Promise<void> {
    const order = await this.orderModel.findById(orderId).exec();
    if (!order || order.status !== OrderStatus.PROCESSING_API) return;
    const product = await this.productModel.findById(order.productId).exec();
    const pkg = await this.packageModel.findById(order.packageId).exec();
    if (!product || !pkg || !product.apiProviderConfig?.providerKey) {
      await this.ordersService.markApiOrderFailed(orderId, 'AUTO_API provider configuration is missing');
      return;
    }
    let result: TopupSubmitResult;
    try {
      result = await this.providerRegistry.pollStatus(product.apiProviderConfig.providerKey, order.orderCode);
    } catch (error) {
      result = { status: 'AMBIGUOUS', reason: error instanceof Error ? error.message : String(error) };
    }
    await this.applyProviderResult(order, product, pkg, result, attempt);
  }

  async purgeExpiredCustomerInputs(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const result = await this.orderModel.updateMany(
      {
        status: { $in: [OrderStatus.COMPLETED, OrderStatus.REFUNDED, OrderStatus.REJECTED_NO_REFUND] },
        updatedAt: { $lte: cutoff },
        customerInputsEncrypted: { $ne: null },
        customerInputsPurgedAt: null,
      },
      { $set: { customerInputsEncrypted: null, customerInputsPurgedAt: now } },
    ).exec();
    return result.modifiedCount;
  }

  private async loadOrderInputs(order: OrderDocument): Promise<{ product: ProductDocument; pkg: PackageDocument; params: TopupParams }> {
    const [product, pkg] = await Promise.all([
      this.productModel.findById(order.productId).exec(),
      this.packageModel.findById(order.packageId).exec(),
    ]);
    if (!product || !pkg) throw new NotFoundException('Order product or package not found');
    const customerInputs: Record<string, string> = { ...(order.customerInputsPlain ?? {}) };
    if (order.customerInputsEncrypted) {
      Object.assign(customerInputs, JSON.parse(this.aesGcmService.decrypt(order.customerInputsEncrypted)) as Record<string, string>);
    }
    return { product, pkg, params: this.toParams(product, { orderCode: order.orderCode, packageCode: pkg.apiPackageCode, customerInputs }) };
  }

  private toParams(product: Pick<Product, 'apiProviderConfig'>, input: { orderCode: string; packageCode: string | null; customerInputs: Record<string, string> }): TopupParams {
    const playerEntry = Object.entries(input.customerInputs).find(([key]) => /player|account|uid|id/i.test(key));
    const playerId = playerEntry?.[1] ?? Object.values(input.customerInputs)[0] ?? '';
    return {
      orderCode: input.orderCode,
      playerId,
      externalProductId: product.apiProviderConfig?.externalProductId ?? '',
      packageCode: input.packageCode,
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
    if (result.status === 'SUCCESS') {
      await this.ordersService.completeOrderAtomically({
        orderId: order.id,
        actor: 'system:auto_api',
        deliveryData: result.deliveredNote ? [result.deliveredNote] : undefined,
        externalApiRef: result.externalApiRef,
        note: `AUTO_API completed (${result.externalApiRef})`,
      });
      return;
    }
    if (result.status === 'REJECTED') {
      if (product.autoRefundOnApiReject) await this.ordersService.autoRefundApiOrder(order.id, result.reason);
      else await this.ordersService.markApiOrderFailed(order.id, result.reason);
      return;
    }
    const maxPolls = this.readInteger('AUTO_API_MAX_POLLS', 6);
    if (attempt >= maxPolls) {
      await this.ordersService.markApiOrderFailed(order.id, `Provider result remains uncertain after ${attempt} checks: ${result.reason}`);
      return;
    }
    await this.queue.enqueueApiStatusPoll(order.id, attempt + 1, this.readInteger('AUTO_API_POLL_DELAY_MS', 10_000));
  }

  private readInteger(key: string, fallback: number): number {
    const value = Number(process.env[key]);
    return Number.isFinite(value) && value > 0 ? Math.trunc(value) : fallback;
  }
}
