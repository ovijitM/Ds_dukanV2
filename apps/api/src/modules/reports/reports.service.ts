import {
  addUsdt,
  DepositMethod,
  DepositStatus,
  FulfillmentMode,
  multiplyUsdt,
  OrderBotStatus,
  OrderStatus,
  OverviewRange,
  ReferralCommissionStatus,
  ReportQueryDto,
  ReportType,
  StaffRole,
  subUsdt,
  TicketStatus,
} from '@dsdukan/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, Types } from 'mongoose';
import { fromDecimal128 } from '../../common/db/decimal128.util';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { AdminAuditLog, AdminAuditLogDocument } from '../audit/schemas/admin-audit-log.schema';
import { FulfillmentGroup, FulfillmentGroupDocument } from '../bots/order-bots/schemas/fulfillment-group.schema';
import { OrderBot, OrderBotDocument } from '../bots/order-bots/schemas/order-bot.schema';
import { Package, PackageDocument } from '../catalog/schemas/package.schema';
import { Product, ProductDocument } from '../catalog/schemas/product.schema';
import { Order, OrderDocument } from '../orders/schemas/order.schema';
import { Deposit, DepositDocument } from '../payments/schemas/deposit.schema';
import { SupportTicket, SupportTicketDocument } from '../support/schemas/support-ticket.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { WalletTransaction, WalletTransactionDocument } from '../wallet/schemas/wallet-transaction.schema';
import { serializeCsv } from './csv.util';
import {
  OverviewActivityItem,
  OverviewAnalyticsView,
  OverviewDailyPoint,
  OverviewDepositMethodSplit,
  OverviewStockAlertItem,
  OverviewTopProductItem,
  ReportColumnDef,
  ReportPageResult,
} from './reports.types';

const FINANCIAL_OVERVIEW_ROLES = new Set<StaffRole>([
  StaffRole.SUPER_ADMIN,
  StaffRole.MANAGER,
  StaffRole.FINANCE,
]);

const DEPOSIT_METHOD_LABELS: Record<DepositMethod, string> = {
  [DepositMethod.BINANCE_PAY_RO]: 'Binance Pay',
  [DepositMethod.BYBIT_PAY_RO]: 'Bybit Pay',
  [DepositMethod.BEP20_USDT]: 'BEP-20 USDT',
};

function computeDeltaPct(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous <= 0) {
    return null;
  }
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function formatUsdtNumber(value: number): string {
  if (!Number.isFinite(value)) return '0.0000';
  return value.toFixed(4);
}

const PENDING_ORDER_STATUSES: readonly OrderStatus[] = [
  OrderStatus.PAID,
  OrderStatus.PROCESSING_API,
  OrderStatus.QUEUED_MANUAL,
  OrderStatus.IN_PROGRESS_MANUAL,
];

const FAILED_ORDER_STATUSES: readonly OrderStatus[] = [
  OrderStatus.FAILED_PENDING_REFUND,
  OrderStatus.REFUNDED,
  OrderStatus.REJECTED_NO_REFUND,
];

const REVENUE_ORDER_STATUSES: readonly OrderStatus[] = [
  OrderStatus.COMPLETED,
  OrderStatus.PARTIALLY_REFUNDED,
  OrderStatus.REFUNDED,
];

const EXPORT_MAX_ROWS = 10_000;

function toUtcDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function buildDateFilter(from?: string, to?: string): { $gte?: Date; $lte?: Date } | undefined {
  if (!from && !to) return undefined;
  const range: { $gte?: Date; $lte?: Date } = {};
  if (from) range.$gte = new Date(from);
  if (to) range.$lte = new Date(to);
  return range;
}

@Injectable()
export class ReportsService {
  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
    @InjectModel(Deposit.name) private readonly depositModel: Model<DepositDocument>,
    @InjectModel(WalletTransaction.name) private readonly walletTxModel: Model<WalletTransactionDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Product.name) private readonly productModel: Model<ProductDocument>,
    @InjectModel(Package.name) private readonly packageModel: Model<PackageDocument>,
    @InjectModel(FulfillmentGroup.name) private readonly groupModel: Model<FulfillmentGroupDocument>,
    @InjectModel(OrderBot.name) private readonly orderBotModel: Model<OrderBotDocument>,
    @InjectModel(AdminAuditLog.name) private readonly auditModel: Model<AdminAuditLogDocument>,
    @InjectModel(SupportTicket.name) private readonly supportTicketModel: Model<SupportTicketDocument>,
    private readonly auditService: AuditService,
  ) {}

  /** Computes executive overview KPIs, continuous UTC daily series, stock alerts, and live ops telemetry. */
  async getOverviewAnalytics(
    options:
      | 7
      | 14
      | 30
      | {
          days?: 7 | 14 | 30;
          range?: OverviewRange;
          lowStockThreshold?: number;
          staffRole?: StaffRole;
        } = {},
  ): Promise<OverviewAnalyticsView> {
    const normalized = typeof options === 'number' ? { days: options } : options;
    const range: OverviewRange =
      normalized.range ??
      (normalized.days === 7 ? '7d' : normalized.days === 30 ? '30d' : '14d');
    const days: 7 | 14 | 30 =
      normalized.days ??
      (range === 'today' || range === '7d' ? 7 : range === '14d' ? 14 : 30);
    const lowStockThreshold = normalized.lowStockThreshold ?? 5;
    const includeFinancials = normalized.staffRole
      ? FINANCIAL_OVERVIEW_ROLES.has(normalized.staffRole)
      : true;

    const now = new Date();
    const todayStartUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const chartStartUtc = new Date(todayStartUtc.getTime() - (days - 1) * 86_400_000);

    let rangeStartUtc: Date | null = null;
    let prevStartUtc: Date | null = null;
    let prevEndUtc: Date | null = null;
    if (range === 'today') {
      rangeStartUtc = todayStartUtc;
      prevStartUtc = new Date(todayStartUtc.getTime() - 86_400_000);
      prevEndUtc = todayStartUtc;
    } else if (range === '7d' || range === '14d' || range === '30d') {
      const spanDays = range === '7d' ? 7 : range === '14d' ? 14 : 30;
      rangeStartUtc = new Date(todayStartUtc.getTime() - (spanDays - 1) * 86_400_000);
      prevStartUtc = new Date(rangeStartUtc.getTime() - spanDays * 86_400_000);
      prevEndUtc = rangeStartUtc;
    }

    const [
      totalUsers,
      newUsersInRange,
      allOrders,
      allDeposits,
      recentOrders,
      recentDeposits,
      products,
      packages,
      orderBots,
      fulfillmentGroups,
      openSupportTickets,
    ] = await Promise.all([
      this.userModel.countDocuments({}),
      rangeStartUtc
        ? this.userModel.countDocuments({ createdAt: { $gte: rangeStartUtc } })
        : this.userModel.countDocuments({}),
      this.orderModel
        .find({})
        .select(
          'status fulfillmentMode quantity refundedQuantity totalAmount refundedAmount unitCostPrice referralCommissionAmount referralCommissionPaid referralCommissionStatus referralCommissionClawedBack packageId productId slaWarnedAt createdAt',
        )
        .lean(),
      this.depositModel
        .find({})
        .select('status method creditedAmount requestedAmount createdAt')
        .lean(),
      this.orderModel
        .find({})
        .sort({ createdAt: -1 })
        .limit(8)
        .select('orderCode status totalAmount productId createdAt')
        .lean(),
      this.depositModel
        .find({})
        .sort({ createdAt: -1 })
        .limit(8)
        .select('depositCode method status creditedAmount requestedAmount createdAt')
        .lean(),
      this.productModel.find({}).select('name fulfillmentMode isActive').lean(),
      this.packageModel
        .find({})
        .select('productId name regionLabel price costPrice stockCountCached isActive')
        .lean(),
      this.orderBotModel.find({}).select('status').lean(),
      this.groupModel.find({ archivedAt: null }).select('isActive telegramChatId').lean(),
      this.supportTicketModel.countDocuments({
        status: { $in: [TicketStatus.OPEN, TicketStatus.IN_PROGRESS] },
      }),
    ]);

    const productMap = new Map(products.map((p) => [p._id.toString(), p]));
    const pkgCostMap = new Map<string, string>(
      packages.map((pkg) => [pkg._id.toString(), fromDecimal128(pkg.costPrice)]),
    );

    const dailyMap = new Map<string, OverviewDailyPoint>();
    for (let i = 0; i < days; i += 1) {
      const day = new Date(chartStartUtc.getTime() + i * 86_400_000);
      const dateKey = toUtcDateKey(day);
      dailyMap.set(dateKey, {
        date: dateKey,
        salesUsdt: '0.0000',
        profitUsdt: '0.0000',
        depositsUsdt: '0.0000',
        orderCount: 0,
        completedCount: 0,
        pendingCount: 0,
        failedCount: 0,
      });
    }

    let rangeTotalOrders = 0;
    let completedOrders = 0;
    let pendingOrders = 0;
    let failedOrders = 0;
    let grossRevenueUsdt = '0.0000';
    let refundedUsdt = '0.0000';
    let estimatedCogsUsdt = '0.0000';
    let referralCommissionsUsdt = '0.0000';

    let prevOrders = 0;
    let prevNetRevenueUsdt = '0.0000';
    let prevTrueNetProfitUsdt = '0.0000';

    const statusBreakdown = { completed: 0, inProgress: 0, queued: 0, failed: 0, refunded: 0 };
    const fulfillmentBreakdown = {
      autoStock: { count: 0, revenueUsdt: '0.0000' },
      manualGroup: { count: 0, revenueUsdt: '0.0000' },
      autoApi: { count: 0, revenueUsdt: '0.0000' },
    };

    const topProductAgg = new Map<
      string,
      { productId: string; productName: string; ordersCount: number; netRevenueUsdt: string; profitUsdt: string }
    >();

    // Live operational counters are always global (all active open orders regardless of range)
    let queuedManualOrders = 0;
    let inProgressManualOrders = 0;
    let slaWarnedOrders = 0;

    for (const order of allOrders) {
      if (order.status === OrderStatus.QUEUED_MANUAL) queuedManualOrders += 1;
      if (order.status === OrderStatus.IN_PROGRESS_MANUAL) {
        inProgressManualOrders += 1;
        if (order.slaWarnedAt) slaWarnedOrders += 1;
      }

      const createdAt = new Date(order.createdAt);
      const inRange = !rangeStartUtc || createdAt >= rangeStartUtc;
      const inPrevRange = Boolean(prevStartUtc && prevEndUtc && createdAt >= prevStartUtc && createdAt < prevEndUtc);

      const totalStr = fromDecimal128(order.totalAmount);
      const refundedStr = fromDecimal128(order.refundedAmount);
      const isRevenueStatus = REVENUE_ORDER_STATUSES.includes(order.status);
      const netSaleStr = isRevenueStatus ? subUsdt(totalStr, refundedStr) : '0.0000';

      let orderCogsStr = '0.0000';
      if (order.status === OrderStatus.COMPLETED || order.status === OrderStatus.PARTIALLY_REFUNDED) {
        const netQty = Math.max(0, order.quantity - (order.refundedQuantity ?? 0));
        const unitCost = order.unitCostPrice
          ? fromDecimal128(order.unitCostPrice)
          : (pkgCostMap.get(order.packageId.toString()) ?? '0.0000');
        orderCogsStr = multiplyUsdt(unitCost, netQty);
      }
      const orderRefStr =
        (order.referralCommissionPaid ||
          order.referralCommissionStatus === ReferralCommissionStatus.PENDING) &&
        !order.referralCommissionClawedBack &&
        order.referralCommissionStatus !== ReferralCommissionStatus.CANCELLED &&
        order.referralCommissionAmount
          ? fromDecimal128(order.referralCommissionAmount)
          : '0.0000';
      const orderProfitStr = isRevenueStatus ? subUsdt(subUsdt(netSaleStr, orderCogsStr), orderRefStr) : '0.0000';

      // Daily chart bucket (always tracks chart window)
      const dateKey = toUtcDateKey(createdAt);
      const bucket = dailyMap.get(dateKey);
      if (bucket) {
        bucket.orderCount += 1;
        if (order.status === OrderStatus.COMPLETED) bucket.completedCount += 1;
        else if (PENDING_ORDER_STATUSES.includes(order.status)) bucket.pendingCount += 1;
        else if (FAILED_ORDER_STATUSES.includes(order.status) || order.status === OrderStatus.PARTIALLY_REFUNDED) {
          bucket.failedCount += 1;
        }
        if (isRevenueStatus && includeFinancials) {
          bucket.salesUsdt = addUsdt(bucket.salesUsdt, netSaleStr);
          bucket.profitUsdt = addUsdt(bucket.profitUsdt, orderProfitStr);
        }
      }

      if (inPrevRange) {
        prevOrders += 1;
        if (isRevenueStatus) {
          prevNetRevenueUsdt = addUsdt(prevNetRevenueUsdt, netSaleStr);
          prevTrueNetProfitUsdt = addUsdt(prevTrueNetProfitUsdt, orderProfitStr);
        }
      }

      if (!inRange) continue;

      rangeTotalOrders += 1;
      if (order.status === OrderStatus.COMPLETED) {
        completedOrders += 1;
        statusBreakdown.completed += 1;
      } else if (PENDING_ORDER_STATUSES.includes(order.status)) {
        pendingOrders += 1;
        if (order.status === OrderStatus.QUEUED_MANUAL || order.status === OrderStatus.PAID) {
          statusBreakdown.queued += 1;
        } else {
          statusBreakdown.inProgress += 1;
        }
      } else if (order.status === OrderStatus.REFUNDED || order.status === OrderStatus.PARTIALLY_REFUNDED) {
        failedOrders += order.status === OrderStatus.REFUNDED ? 1 : 0;
        statusBreakdown.refunded += 1;
      } else if (FAILED_ORDER_STATUSES.includes(order.status)) {
        failedOrders += 1;
        statusBreakdown.failed += 1;
      }

      if (order.fulfillmentMode === FulfillmentMode.AUTO_STOCK) {
        fulfillmentBreakdown.autoStock.count += 1;
        if (includeFinancials) {
          fulfillmentBreakdown.autoStock.revenueUsdt = addUsdt(fulfillmentBreakdown.autoStock.revenueUsdt, netSaleStr);
        }
      } else if (order.fulfillmentMode === FulfillmentMode.MANUAL_GROUP) {
        fulfillmentBreakdown.manualGroup.count += 1;
        if (includeFinancials) {
          fulfillmentBreakdown.manualGroup.revenueUsdt = addUsdt(fulfillmentBreakdown.manualGroup.revenueUsdt, netSaleStr);
        }
      } else if (order.fulfillmentMode === FulfillmentMode.AUTO_API) {
        fulfillmentBreakdown.autoApi.count += 1;
        if (includeFinancials) {
          fulfillmentBreakdown.autoApi.revenueUsdt = addUsdt(fulfillmentBreakdown.autoApi.revenueUsdt, netSaleStr);
        }
      }

      if (isRevenueStatus) {
        grossRevenueUsdt = addUsdt(grossRevenueUsdt, totalStr);
        refundedUsdt = addUsdt(refundedUsdt, refundedStr);
        estimatedCogsUsdt = addUsdt(estimatedCogsUsdt, orderCogsStr);
        referralCommissionsUsdt = addUsdt(referralCommissionsUsdt, orderRefStr);
      }

      const pid = order.productId.toString();
      const prodDoc = productMap.get(pid);
      const existingProd = topProductAgg.get(pid) ?? {
        productId: pid,
        productName: prodDoc?.name ?? 'Unknown Product',
        ordersCount: 0,
        netRevenueUsdt: '0.0000',
        profitUsdt: '0.0000',
      };
      existingProd.ordersCount += 1;
      if (includeFinancials && isRevenueStatus) {
        existingProd.netRevenueUsdt = addUsdt(existingProd.netRevenueUsdt, netSaleStr);
        existingProd.profitUsdt = addUsdt(existingProd.profitUsdt, orderProfitStr);
      }
      topProductAgg.set(pid, existingProd);
    }

    let totalDepositsUsdt = '0.0000';
    let prevDepositsUsdt = '0.0000';
    let pendingDepositExceptions = 0;

    const depositMethodMap = new Map<DepositMethod, OverviewDepositMethodSplit>([
      [DepositMethod.BINANCE_PAY_RO, { method: DepositMethod.BINANCE_PAY_RO, label: DEPOSIT_METHOD_LABELS[DepositMethod.BINANCE_PAY_RO], amountUsdt: '0.0000', count: 0 }],
      [DepositMethod.BYBIT_PAY_RO, { method: DepositMethod.BYBIT_PAY_RO, label: DEPOSIT_METHOD_LABELS[DepositMethod.BYBIT_PAY_RO], amountUsdt: '0.0000', count: 0 }],
      [DepositMethod.BEP20_USDT, { method: DepositMethod.BEP20_USDT, label: DEPOSIT_METHOD_LABELS[DepositMethod.BEP20_USDT], amountUsdt: '0.0000', count: 0 }],
    ]);

    for (const deposit of allDeposits) {
      if (deposit.status === DepositStatus.EXCEPTION) {
        pendingDepositExceptions += 1;
      }
      if (deposit.status !== DepositStatus.VERIFIED_CREDITED) continue;

      const credited = fromDecimal128(deposit.creditedAmount);
      const createdAt = new Date(deposit.createdAt);
      const dateKey = toUtcDateKey(createdAt);
      const bucket = dailyMap.get(dateKey);
      if (bucket && includeFinancials) {
        bucket.depositsUsdt = addUsdt(bucket.depositsUsdt, credited);
      }

      if (prevStartUtc && prevEndUtc && createdAt >= prevStartUtc && createdAt < prevEndUtc) {
        prevDepositsUsdt = addUsdt(prevDepositsUsdt, credited);
      }

      if (!rangeStartUtc || createdAt >= rangeStartUtc) {
        totalDepositsUsdt = addUsdt(totalDepositsUsdt, credited);
        const entry = depositMethodMap.get(deposit.method);
        if (entry && includeFinancials) {
          entry.amountUsdt = addUsdt(entry.amountUsdt, credited);
          entry.count += 1;
        }
      }
    }

    const netRevenueUsdt = subUsdt(grossRevenueUsdt, refundedUsdt);
    const netMarginUsdt = subUsdt(netRevenueUsdt, estimatedCogsUsdt);
    const trueNetProfitUsdt = subUsdt(netMarginUsdt, referralCommissionsUsdt);

    const netRevNum = Number(netRevenueUsdt);
    const trueProfitNum = Number(trueNetProfitUsdt);
    const profitMarginPct = netRevNum > 0 ? Math.round((trueProfitNum / netRevNum) * 1000) / 10 : 0;
    const averageOrderValueUsdt =
      completedOrders > 0 ? formatUsdtNumber(netRevNum / completedOrders) : '0.0000';

    // Stock & Low-Stock Health (active AUTO_STOCK packages only)
    let totalAutoStockPackages = 0;
    let totalAvailableUnits = 0;
    let healthyCount = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    const stockAlerts: OverviewStockAlertItem[] = [];

    for (const pkg of packages) {
      if (!pkg.isActive) continue;
      const prod = productMap.get(pkg.productId.toString());
      if (!prod || !prod.isActive || prod.fulfillmentMode !== FulfillmentMode.AUTO_STOCK) continue;
      totalAutoStockPackages += 1;
      const count = pkg.stockCountCached ?? 0;
      totalAvailableUnits += count;
      if (count === 0) {
        outOfStockCount += 1;
        stockAlerts.push({
          packageId: pkg._id.toString(),
          productId: pkg.productId.toString(),
          productName: prod.name,
          packageName: pkg.name,
          regionLabel: pkg.regionLabel ?? null,
          stockCountCached: 0,
          priceUsdt: fromDecimal128(pkg.price),
          severity: 'OUT_OF_STOCK',
        });
      } else if (count <= lowStockThreshold) {
        lowStockCount += 1;
        stockAlerts.push({
          packageId: pkg._id.toString(),
          productId: pkg.productId.toString(),
          productName: prod.name,
          packageName: pkg.name,
          regionLabel: pkg.regionLabel ?? null,
          stockCountCached: count,
          priceUsdt: fromDecimal128(pkg.price),
          severity: 'LOW_STOCK',
        });
      } else {
        healthyCount += 1;
      }
    }
    stockAlerts.sort((a, b) => a.stockCountCached - b.stockCountCached || a.productName.localeCompare(b.productName));

    const topProducts: OverviewTopProductItem[] = Array.from(topProductAgg.values())
      .sort((a, b) =>
        includeFinancials
          ? Number(b.netRevenueUsdt) - Number(a.netRevenueUsdt) || b.ordersCount - a.ordersCount
          : b.ordersCount - a.ordersCount,
      )
      .slice(0, 6);

    const activeOrderBots = orderBots.filter((b) => b.status === OrderBotStatus.ACTIVE).length;
    const errorOrderBots = orderBots.filter((b) => b.status === OrderBotStatus.WEBHOOK_ERROR).length;
    const activeFulfillmentGroups = fulfillmentGroups.filter(
      (g) => g.isActive && g.telegramChatId && !String(g.telegramChatId).startsWith('pending:'),
    ).length;

    const recentActivity: OverviewActivityItem[] = [
      ...recentOrders.map((order) => ({
        id: order._id.toString(),
        kind: 'ORDER' as const,
        code: order.orderCode,
        label: productMap.get(order.productId.toString())?.name ?? 'Order',
        status: order.status,
        amountUsdt: includeFinancials ? fromDecimal128(order.totalAmount) : '0.0000',
        createdAt: new Date(order.createdAt).toISOString(),
      })),
      ...(includeFinancials
        ? recentDeposits.map((deposit) => ({
            id: deposit._id.toString(),
            kind: 'DEPOSIT' as const,
            code: deposit.depositCode,
            label: DEPOSIT_METHOD_LABELS[deposit.method] ?? String(deposit.method),
            status: deposit.status,
            amountUsdt:
              fromDecimal128(deposit.creditedAmount) !== '0.0000'
                ? fromDecimal128(deposit.creditedAmount)
                : fromDecimal128(deposit.requestedAmount),
            createdAt: new Date(deposit.createdAt).toISOString(),
          }))
        : []),
    ]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, 10);

    return {
      days,
      range,
      includeFinancials,
      generatedAt: now.toISOString(),
      kpis: {
        totalUsers,
        newUsersInRange,
        totalOrders: rangeTotalOrders,
        completedOrders,
        pendingOrders,
        failedOrders,
        totalDepositsUsdt: includeFinancials ? totalDepositsUsdt : '0.0000',
        grossRevenueUsdt: includeFinancials ? grossRevenueUsdt : '0.0000',
        refundedUsdt: includeFinancials ? refundedUsdt : '0.0000',
        netRevenueUsdt: includeFinancials ? netRevenueUsdt : '0.0000',
        estimatedCogsUsdt: includeFinancials ? estimatedCogsUsdt : '0.0000',
        netMarginUsdt: includeFinancials ? netMarginUsdt : '0.0000',
        referralCommissionsUsdt: includeFinancials ? referralCommissionsUsdt : '0.0000',
        trueNetProfitUsdt: includeFinancials ? trueNetProfitUsdt : '0.0000',
        profitMarginPct: includeFinancials ? profitMarginPct : 0,
        averageOrderValueUsdt: includeFinancials ? averageOrderValueUsdt : '0.0000',
        deltas: {
          netRevenuePct: includeFinancials && range !== 'all' ? computeDeltaPct(netRevNum, Number(prevNetRevenueUsdt)) : null,
          trueNetProfitPct: includeFinancials && range !== 'all' ? computeDeltaPct(trueProfitNum, Number(prevTrueNetProfitUsdt)) : null,
          totalDepositsPct: includeFinancials && range !== 'all' ? computeDeltaPct(Number(totalDepositsUsdt), Number(prevDepositsUsdt)) : null,
          totalOrdersPct: range !== 'all' ? computeDeltaPct(rangeTotalOrders, prevOrders) : null,
        },
      },
      dailySeries: Array.from(dailyMap.values()),
      statusBreakdown,
      fulfillmentBreakdown,
      depositMethods: includeFinancials ? Array.from(depositMethodMap.values()) : [],
      topProducts,
      stockHealth: {
        lowStockThreshold,
        totalAutoStockPackages,
        totalAvailableUnits,
        healthyCount,
        lowStockCount,
        outOfStockCount,
        alerts: stockAlerts.slice(0, 15),
      },
      operations: {
        queuedManualOrders,
        inProgressManualOrders,
        slaWarnedOrders,
        pendingDepositExceptions,
        openSupportTickets,
        totalOrderBots: orderBots.length,
        activeOrderBots,
        errorOrderBots,
        activeFulfillmentGroups,
        totalFulfillmentGroups: fulfillmentGroups.length,
      },
      recentActivity,
    };
  }

  /** Runs a paginated report query for one of the 7 canonical report types. */
  async getReport(type: ReportType, query: ReportQueryDto): Promise<ReportPageResult> {
    switch (type) {
      case 'orders':
        return this.buildOrdersReport(query);
      case 'sales_margin':
        return this.buildSalesMarginReport(query);
      case 'deposits':
        return this.buildDepositsReport(query);
      case 'wallet_transactions':
        return this.buildWalletTransactionsReport(query);
      case 'product_performance':
        return this.buildProductPerformanceReport(query);
      case 'fulfillment_sla':
        return this.buildFulfillmentSlaReport(query);
      case 'audit_logs':
        return this.buildAuditLogsReport(query);
    }
  }

  /** Exports a formula-safe CSV for the requested report and records REPORT_EXPORTED in audit logs. */
  async exportReportCsv(
    type: ReportType,
    query: ReportQueryDto,
    actor: AuditActorMeta,
  ): Promise<{ filename: string; csv: string }> {
    const result = await this.getReport(type, {
      ...query,
      page: 1,
      limit: EXPORT_MAX_ROWS,
    });
    const csv = serializeCsv(result.columns, result.items);
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const filename = `dsdukan-${type}-${stamp}.csv`;

    await this.auditService.record({
      ...actor,
      action: 'REPORT_EXPORTED',
      module: 'reports',
      targetId: type,
      afterSnapshot: {
        type,
        rowCount: result.items.length,
        from: query.from ?? null,
        to: query.to ?? null,
      },
    });

    return { filename, csv };
  }

  private async buildOrdersReport(query: ReportQueryDto): Promise<ReportPageResult> {
    const filter: FilterQuery<OrderDocument> = {};
    const dateRange = buildDateFilter(query.from, query.to);
    if (dateRange) filter.createdAt = dateRange;
    if (query.status) filter.status = query.status;
    if (query.fulfillmentMode) filter.fulfillmentMode = query.fulfillmentMode;
    if (query.assignedOrderBotId) filter.assignedOrderBotId = new Types.ObjectId(query.assignedOrderBotId);

    const [allDocs, pageDocs, total] = await Promise.all([
      this.orderModel.find(filter).select('totalAmount refundedAmount status').lean(),
      this.orderModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      this.orderModel.countDocuments(filter),
    ]);

    const userIds = Array.from(new Set(pageDocs.map((d) => d.userId.toString())));
    const productIds = Array.from(new Set(pageDocs.map((d) => d.productId.toString())));
    const pkgIds = Array.from(new Set(pageDocs.map((d) => d.packageId.toString())));

    const [users, products, packages] = await Promise.all([
      this.userModel.find({ _id: { $in: userIds } }).select('telegramId username').lean(),
      this.productModel.find({ _id: { $in: productIds } }).select('name').lean(),
      this.packageModel.find({ _id: { $in: pkgIds } }).select('name').lean(),
    ]);

    const userMap = new Map(users.map((u) => [u._id.toString(), u]));
    const productMap = new Map(products.map((p) => [p._id.toString(), p.name]));
    const pkgMap = new Map(packages.map((p) => [p._id.toString(), p.name]));

    let totalUsdt = '0.0000';
    let refundedUsdt = '0.0000';
    for (const doc of allDocs) {
      totalUsdt = addUsdt(totalUsdt, fromDecimal128(doc.totalAmount));
      refundedUsdt = addUsdt(refundedUsdt, fromDecimal128(doc.refundedAmount));
    }

    const columns: ReportColumnDef[] = [
      { key: 'orderCode', label: 'Order Code' },
      { key: 'customerUsername', label: 'Customer' },
      { key: 'productName', label: 'Product' },
      { key: 'packageName', label: 'Package' },
      { key: 'fulfillmentMode', label: 'Mode' },
      { key: 'status', label: 'Status' },
      { key: 'quantity', label: 'Qty', numeric: true },
      { key: 'totalAmountUsdt', label: 'Total (USDT)', numeric: true },
      { key: 'refundedAmountUsdt', label: 'Refunded (USDT)', numeric: true },
      { key: 'createdAt', label: 'Created At' },
    ];

    const items = pageDocs.map((doc) => {
      const user = userMap.get(doc.userId.toString());
      return {
        orderCode: doc.orderCode,
        customerUsername: user?.username ?? user?.telegramId ?? doc.userId.toString(),
        productName: productMap.get(doc.productId.toString()) ?? doc.productId.toString(),
        packageName: pkgMap.get(doc.packageId.toString()) ?? doc.packageId.toString(),
        fulfillmentMode: doc.fulfillmentMode,
        status: doc.status,
        quantity: doc.quantity,
        totalAmountUsdt: fromDecimal128(doc.totalAmount),
        refundedAmountUsdt: fromDecimal128(doc.refundedAmount),
        createdAt: new Date(doc.createdAt).toISOString(),
      };
    });

    return {
      type: 'orders',
      summary: {
        totalOrders: total,
        grossTotalUsdt: totalUsdt,
        refundedUsdt,
        netTotalUsdt: subUsdt(totalUsdt, refundedUsdt),
      },
      columns,
      items,
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  private async buildSalesMarginReport(query: ReportQueryDto): Promise<ReportPageResult> {
    const filter: FilterQuery<OrderDocument> = {
      status: { $in: [...REVENUE_ORDER_STATUSES] },
    };
    const dateRange = buildDateFilter(query.from, query.to);
    if (dateRange) filter.createdAt = dateRange;
    if (query.fulfillmentMode) filter.fulfillmentMode = query.fulfillmentMode;

    const [orders, packages] = await Promise.all([
      this.orderModel.find(filter).sort({ createdAt: -1 }).lean(),
      this.packageModel.find({}).select('costPrice').lean(),
    ]);

    const pkgCostMap = new Map(packages.map((p) => [p._id.toString(), fromDecimal128(p.costPrice)]));

    let grossRevenueUsdt = '0.0000';
    let refundedUsdt = '0.0000';
    let estimatedCogsUsdt = '0.0000';

    const byDate = new Map<
      string,
      {
        date: string;
        ordersCount: number;
        grossRevenueUsdt: string;
        refundedUsdt: string;
        netRevenueUsdt: string;
        estimatedCogsUsdt: string;
        netMarginUsdt: string;
      }
    >();

    for (const order of orders) {
      const dateKey = toUtcDateKey(new Date(order.createdAt));
      const totalStr = fromDecimal128(order.totalAmount);
      const refundedStr = fromDecimal128(order.refundedAmount);
      const netRev = subUsdt(totalStr, refundedStr);

      let cogs = '0.0000';
      if (order.status === OrderStatus.COMPLETED || order.status === OrderStatus.PARTIALLY_REFUNDED) {
        const netQty = Math.max(0, order.quantity - (order.refundedQuantity ?? 0));
        const unitCost = order.unitCostPrice
          ? fromDecimal128(order.unitCostPrice)
          : (pkgCostMap.get(order.packageId.toString()) ?? '0.0000');
        cogs = multiplyUsdt(unitCost, netQty);
      }

      grossRevenueUsdt = addUsdt(grossRevenueUsdt, totalStr);
      refundedUsdt = addUsdt(refundedUsdt, refundedStr);
      estimatedCogsUsdt = addUsdt(estimatedCogsUsdt, cogs);

      const row = byDate.get(dateKey) ?? {
        date: dateKey,
        ordersCount: 0,
        grossRevenueUsdt: '0.0000',
        refundedUsdt: '0.0000',
        netRevenueUsdt: '0.0000',
        estimatedCogsUsdt: '0.0000',
        netMarginUsdt: '0.0000',
      };
      row.ordersCount += 1;
      row.grossRevenueUsdt = addUsdt(row.grossRevenueUsdt, totalStr);
      row.refundedUsdt = addUsdt(row.refundedUsdt, refundedStr);
      row.netRevenueUsdt = addUsdt(row.netRevenueUsdt, netRev);
      row.estimatedCogsUsdt = addUsdt(row.estimatedCogsUsdt, cogs);
      row.netMarginUsdt = subUsdt(row.netRevenueUsdt, row.estimatedCogsUsdt);
      byDate.set(dateKey, row);
    }

    const netRevenueUsdt = subUsdt(grossRevenueUsdt, refundedUsdt);
    const netMarginUsdt = subUsdt(netRevenueUsdt, estimatedCogsUsdt);

    const allRows = Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
    const pagedRows = allRows.slice((query.page - 1) * query.limit, query.page * query.limit);

    const columns: ReportColumnDef[] = [
      { key: 'date', label: 'UTC Date' },
      { key: 'ordersCount', label: 'Orders', numeric: true },
      { key: 'grossRevenueUsdt', label: 'Gross Revenue (USDT)', numeric: true },
      { key: 'refundedUsdt', label: 'Refunded (USDT)', numeric: true },
      { key: 'netRevenueUsdt', label: 'Net Revenue (USDT)', numeric: true },
      { key: 'estimatedCogsUsdt', label: 'Est. COGS (USDT)', numeric: true },
      { key: 'netMarginUsdt', label: 'Net Margin (USDT)', numeric: true },
    ];

    return {
      type: 'sales_margin',
      summary: {
        ordersCount: orders.length,
        grossRevenueUsdt,
        refundedUsdt,
        netRevenueUsdt,
        estimatedCogsUsdt,
        netMarginUsdt,
      },
      columns,
      items: pagedRows,
      total: allRows.length,
      page: query.page,
      limit: query.limit,
    };
  }

  private async buildDepositsReport(query: ReportQueryDto): Promise<ReportPageResult> {
    const filter: FilterQuery<DepositDocument> = {};
    const dateRange = buildDateFilter(query.from, query.to);
    if (dateRange) filter.createdAt = dateRange;
    if (query.method) filter.method = query.method;
    if (query.depositStatus) filter.status = query.depositStatus;

    const [allDocs, pageDocs, total] = await Promise.all([
      this.depositModel.find(filter).select('status creditedAmount').lean(),
      this.depositModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      this.depositModel.countDocuments(filter),
    ]);

    const userIds = Array.from(new Set(pageDocs.map((d) => d.userId.toString())));
    const users = await this.userModel.find({ _id: { $in: userIds } }).select('telegramId username').lean();
    const userMap = new Map(users.map((u) => [u._id.toString(), u]));

    let verifiedCount = 0;
    let exceptionCount = 0;
    let totalCreditedUsdt = '0.0000';
    for (const doc of allDocs) {
      if (doc.status === DepositStatus.VERIFIED_CREDITED) {
        verifiedCount += 1;
        totalCreditedUsdt = addUsdt(totalCreditedUsdt, fromDecimal128(doc.creditedAmount));
      } else if (doc.status === DepositStatus.EXCEPTION) {
        exceptionCount += 1;
      }
    }

    const columns: ReportColumnDef[] = [
      { key: 'depositCode', label: 'Deposit Code' },
      { key: 'customerUsername', label: 'Customer' },
      { key: 'method', label: 'Method' },
      { key: 'status', label: 'Status' },
      { key: 'requestedAmountUsdt', label: 'Requested (USDT)', numeric: true },
      { key: 'creditedAmountUsdt', label: 'Credited (USDT)', numeric: true },
      { key: 'reference', label: 'Tx / Order Ref' },
      { key: 'createdAt', label: 'Created At' },
    ];

    const items = pageDocs.map((doc) => {
      const user = userMap.get(doc.userId.toString());
      return {
        depositCode: doc.depositCode,
        customerUsername: user?.username ?? user?.telegramId ?? doc.userId.toString(),
        method: doc.method,
        status: doc.status,
        requestedAmountUsdt: fromDecimal128(doc.requestedAmount),
        creditedAmountUsdt: fromDecimal128(doc.creditedAmount),
        reference: doc.txHash ?? doc.providerTxId ?? doc.providerOrderId ?? '-',
        createdAt: new Date(doc.createdAt).toISOString(),
      };
    });

    return {
      type: 'deposits',
      summary: {
        totalDeposits: total,
        verifiedCount,
        exceptionCount,
        totalCreditedUsdt,
      },
      columns,
      items,
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  private async buildWalletTransactionsReport(query: ReportQueryDto): Promise<ReportPageResult> {
    const filter: FilterQuery<WalletTransactionDocument> = {};
    const dateRange = buildDateFilter(query.from, query.to);
    if (dateRange) filter.createdAt = dateRange;
    if (query.txType) filter.type = query.txType;

    const [allDocs, pageDocs, total] = await Promise.all([
      this.walletTxModel.find(filter).select('amount').lean(),
      this.walletTxModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      this.walletTxModel.countDocuments(filter),
    ]);

    const userIds = Array.from(new Set(pageDocs.map((d) => d.userId.toString())));
    const users = await this.userModel.find({ _id: { $in: userIds } }).select('telegramId username').lean();
    const userMap = new Map(users.map((u) => [u._id.toString(), u]));

    let netFlowUsdt = '0.0000';
    for (const doc of allDocs) {
      netFlowUsdt = addUsdt(netFlowUsdt, fromDecimal128(doc.amount));
    }

    const columns: ReportColumnDef[] = [
      { key: 'txCode', label: 'Tx Code' },
      { key: 'customerUsername', label: 'Customer' },
      { key: 'type', label: 'Type' },
      { key: 'amountUsdt', label: 'Amount (USDT)', numeric: true },
      { key: 'balanceBeforeUsdt', label: 'Before (USDT)', numeric: true },
      { key: 'balanceAfterUsdt', label: 'After (USDT)', numeric: true },
      { key: 'referenceId', label: 'Reference' },
      { key: 'note', label: 'Note' },
      { key: 'createdAt', label: 'Created At' },
    ];

    const items = pageDocs.map((doc) => {
      const user = userMap.get(doc.userId.toString());
      return {
        txCode: doc.txCode,
        customerUsername: user?.username ?? user?.telegramId ?? doc.userId.toString(),
        type: doc.type,
        amountUsdt: fromDecimal128(doc.amount),
        balanceBeforeUsdt: fromDecimal128(doc.balanceBefore),
        balanceAfterUsdt: fromDecimal128(doc.balanceAfter),
        referenceId: doc.referenceId,
        note: doc.note,
        createdAt: new Date(doc.createdAt).toISOString(),
      };
    });

    return {
      type: 'wallet_transactions',
      summary: {
        totalTransactions: total,
        netFlowUsdt,
      },
      columns,
      items,
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  private async buildProductPerformanceReport(query: ReportQueryDto): Promise<ReportPageResult> {
    const filter: FilterQuery<OrderDocument> = {
      status: { $in: [...REVENUE_ORDER_STATUSES] },
    };
    const dateRange = buildDateFilter(query.from, query.to);
    if (dateRange) filter.createdAt = dateRange;
    if (query.fulfillmentMode) filter.fulfillmentMode = query.fulfillmentMode;

    const [orders, products, packages] = await Promise.all([
      this.orderModel.find(filter).lean(),
      this.productModel.find({}).select('name fulfillmentMode').lean(),
      this.packageModel.find({}).select('costPrice').lean(),
    ]);

    const productMap = new Map(products.map((p) => [p._id.toString(), p]));
    const pkgCostMap = new Map(packages.map((p) => [p._id.toString(), fromDecimal128(p.costPrice)]));

    const byProduct = new Map<
      string,
      {
        productName: string;
        fulfillmentMode: string;
        ordersCount: number;
        unitsSold: number;
        netRevenueUsdt: string;
        estimatedCogsUsdt: string;
        netMarginUsdt: string;
      }
    >();

    let totalNetRevenueUsdt = '0.0000';
    let totalMarginUsdt = '0.0000';

    for (const order of orders) {
      const pid = order.productId.toString();
      const prod = productMap.get(pid);
      const netRev = subUsdt(fromDecimal128(order.totalAmount), fromDecimal128(order.refundedAmount));
      const netQty =
        order.status === OrderStatus.COMPLETED || order.status === OrderStatus.PARTIALLY_REFUNDED
          ? Math.max(0, order.quantity - (order.refundedQuantity ?? 0))
          : 0;
      const unitCost = order.unitCostPrice
        ? fromDecimal128(order.unitCostPrice)
        : (pkgCostMap.get(order.packageId.toString()) ?? '0.0000');
      const cogs = multiplyUsdt(unitCost, netQty);

      const entry = byProduct.get(pid) ?? {
        productName: prod?.name ?? pid,
        fulfillmentMode: prod?.fulfillmentMode ?? order.fulfillmentMode,
        ordersCount: 0,
        unitsSold: 0,
        netRevenueUsdt: '0.0000',
        estimatedCogsUsdt: '0.0000',
        netMarginUsdt: '0.0000',
      };
      entry.ordersCount += 1;
      entry.unitsSold += netQty;
      entry.netRevenueUsdt = addUsdt(entry.netRevenueUsdt, netRev);
      entry.estimatedCogsUsdt = addUsdt(entry.estimatedCogsUsdt, cogs);
      entry.netMarginUsdt = subUsdt(entry.netRevenueUsdt, entry.estimatedCogsUsdt);
      byProduct.set(pid, entry);

      totalNetRevenueUsdt = addUsdt(totalNetRevenueUsdt, netRev);
      totalMarginUsdt = addUsdt(totalMarginUsdt, subUsdt(netRev, cogs));
    }

    const allRows = Array.from(byProduct.values()).sort((a, b) => b.ordersCount - a.ordersCount);
    const pagedRows = allRows.slice((query.page - 1) * query.limit, query.page * query.limit);

    const columns: ReportColumnDef[] = [
      { key: 'productName', label: 'Product' },
      { key: 'fulfillmentMode', label: 'Mode' },
      { key: 'ordersCount', label: 'Orders', numeric: true },
      { key: 'unitsSold', label: 'Net Units', numeric: true },
      { key: 'netRevenueUsdt', label: 'Net Revenue (USDT)', numeric: true },
      { key: 'estimatedCogsUsdt', label: 'Est. COGS (USDT)', numeric: true },
      { key: 'netMarginUsdt', label: 'Net Margin (USDT)', numeric: true },
    ];

    return {
      type: 'product_performance',
      summary: {
        productsTracked: allRows.length,
        totalNetRevenueUsdt,
        totalMarginUsdt,
      },
      columns,
      items: pagedRows,
      total: allRows.length,
      page: query.page,
      limit: query.limit,
    };
  }

  private async buildFulfillmentSlaReport(query: ReportQueryDto): Promise<ReportPageResult> {
    const filter: FilterQuery<OrderDocument> = {
      fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    };
    const dateRange = buildDateFilter(query.from, query.to);
    if (dateRange) filter.createdAt = dateRange;
    if (query.assignedOrderBotId) filter.assignedOrderBotId = new Types.ObjectId(query.assignedOrderBotId);

    const [orders, groups, bots] = await Promise.all([
      this.orderModel.find(filter).sort({ createdAt: -1 }).lean(),
      this.groupModel.find({}).select('name').lean(),
      this.orderBotModel.find({}).select('name botUsername').lean(),
    ]);

    const groupMap = new Map(groups.map((g) => [g._id.toString(), g.name]));
    const botMap = new Map(bots.map((b) => [b._id.toString(), `@${b.botUsername}`]));

    let claimedCount = 0;
    let completedCount = 0;
    let totalClaimMs = 0;
    let totalCompleteMs = 0;

    const allRows = orders.map((order) => {
      const createdMs = new Date(order.createdAt).getTime();
      const claimMs = order.claimedAt ? Math.max(0, new Date(order.claimedAt).getTime() - createdMs) : null;
      if (claimMs !== null) {
        claimedCount += 1;
        totalClaimMs += claimMs;
      }

      let activeHandleMs: number | null = null;
      if (order.status === OrderStatus.COMPLETED && order.claimedAt) {
        const rawHandle = new Date(order.updatedAt).getTime() - new Date(order.claimedAt).getTime();
        activeHandleMs = Math.max(0, rawHandle - (order.slaPausedDurationMs ?? 0));
        completedCount += 1;
        totalCompleteMs += activeHandleMs;
      }

      return {
        orderCode: order.orderCode,
        groupName: order.assignedGroupId ? (groupMap.get(order.assignedGroupId.toString()) ?? '-') : '-',
        orderBot: order.assignedOrderBotId ? (botMap.get(order.assignedOrderBotId.toString()) ?? '-') : '-',
        operatorTelegramId: order.claimedByOperatorTelegramId ?? '-',
        status: order.status,
        claimSeconds: claimMs !== null ? Math.round(claimMs / 1000) : null,
        activeHandleSeconds: activeHandleMs !== null ? Math.round(activeHandleMs / 1000) : null,
        slaWarned: order.slaWarnedAt ? 'YES' : 'NO',
        createdAt: new Date(order.createdAt).toISOString(),
      };
    });

    const pagedRows = allRows.slice((query.page - 1) * query.limit, query.page * query.limit);

    const columns: ReportColumnDef[] = [
      { key: 'orderCode', label: 'Order Code' },
      { key: 'groupName', label: 'Group' },
      { key: 'orderBot', label: 'Order Bot' },
      { key: 'operatorTelegramId', label: 'Operator TG ID' },
      { key: 'status', label: 'Status' },
      { key: 'claimSeconds', label: 'Claim Sec', numeric: true },
      { key: 'activeHandleSeconds', label: 'Active Handle Sec', numeric: true },
      { key: 'slaWarned', label: 'SLA Warned' },
      { key: 'createdAt', label: 'Created At' },
    ];

    return {
      type: 'fulfillment_sla',
      summary: {
        manualOrders: orders.length,
        claimedCount,
        completedCount,
        avgClaimSeconds: claimedCount > 0 ? Math.round(totalClaimMs / claimedCount / 1000) : 0,
        avgActiveHandleSeconds: completedCount > 0 ? Math.round(totalCompleteMs / completedCount / 1000) : 0,
      },
      columns,
      items: pagedRows,
      total: allRows.length,
      page: query.page,
      limit: query.limit,
    };
  }

  private async buildAuditLogsReport(query: ReportQueryDto): Promise<ReportPageResult> {
    const filter: FilterQuery<AdminAuditLogDocument> = {};
    const dateRange = buildDateFilter(query.from, query.to);
    if (dateRange) filter.createdAt = dateRange;
    if (query.module) filter.module = query.module;

    const [pageDocs, total] = await Promise.all([
      this.auditModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      this.auditModel.countDocuments(filter),
    ]);

    const columns: ReportColumnDef[] = [
      { key: 'createdAt', label: 'Timestamp' },
      { key: 'staffEmail', label: 'Staff Email' },
      { key: 'module', label: 'Module' },
      { key: 'action', label: 'Action' },
      { key: 'targetId', label: 'Target ID' },
      { key: 'ipAddress', label: 'IP Address' },
    ];

    const items = pageDocs.map((doc) => ({
      createdAt: new Date(doc.createdAt).toISOString(),
      staffEmail: doc.staffEmail,
      module: doc.module,
      action: doc.action,
      targetId: doc.targetId ?? '-',
      ipAddress: doc.ipAddress ?? '-',
    }));

    return {
      type: 'audit_logs',
      summary: {
        totalEntries: total,
      },
      columns,
      items,
      total,
      page: query.page,
      limit: query.limit,
    };
  }
}
