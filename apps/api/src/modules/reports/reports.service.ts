import {
  addUsdt,
  DepositStatus,
  FulfillmentMode,
  multiplyUsdt,
  OrderStatus,
  ReportQueryDto,
  ReportType,
  subUsdt,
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
import { User, UserDocument } from '../users/schemas/user.schema';
import { WalletTransaction, WalletTransactionDocument } from '../wallet/schemas/wallet-transaction.schema';
import { serializeCsv } from './csv.util';
import {
  OverviewActivityItem,
  OverviewAnalyticsView,
  OverviewDailyPoint,
  ReportColumnDef,
  ReportPageResult,
} from './reports.types';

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
    private readonly auditService: AuditService,
  ) {}

  /** Computes executive overview KPIs, continuous UTC daily series, and recent activity feed. */
  async getOverviewAnalytics(days: 7 | 14 | 30): Promise<OverviewAnalyticsView> {
    const now = new Date();
    const startUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)));

    const [
      totalUsers,
      allOrders,
      verifiedDeposits,
      recentOrders,
      recentDeposits,
      packages,
    ] = await Promise.all([
      this.userModel.countDocuments({}),
      this.orderModel
        .find({})
        .select('status quantity refundedQuantity totalAmount refundedAmount unitCostPrice packageId createdAt')
        .lean(),
      this.depositModel
        .find({ status: DepositStatus.VERIFIED_CREDITED })
        .select('creditedAmount createdAt')
        .lean(),
      this.orderModel
        .find({})
        .sort({ createdAt: -1 })
        .limit(6)
        .select('orderCode status totalAmount createdAt')
        .lean(),
      this.depositModel
        .find({})
        .sort({ createdAt: -1 })
        .limit(6)
        .select('depositCode status creditedAmount requestedAmount createdAt')
        .lean(),
      this.packageModel.find({}).select('costPrice').lean(),
    ]);

    const pkgCostMap = new Map<string, string>(
      packages.map((pkg) => [pkg._id.toString(), fromDecimal128(pkg.costPrice)]),
    );

    let completedOrders = 0;
    let pendingOrders = 0;
    let failedOrders = 0;
    let grossRevenueUsdt = '0.0000';
    let refundedUsdt = '0.0000';
    let estimatedCogsUsdt = '0.0000';

    const dailyMap = new Map<string, OverviewDailyPoint>();
    for (let i = 0; i < days; i += 1) {
      const day = new Date(startUtc.getTime() + i * 86_400_000);
      const dateKey = toUtcDateKey(day);
      dailyMap.set(dateKey, { date: dateKey, salesUsdt: '0.0000', depositsUsdt: '0.0000', orderCount: 0 });
    }

    for (const order of allOrders) {
      if (order.status === OrderStatus.COMPLETED) completedOrders += 1;
      else if (PENDING_ORDER_STATUSES.includes(order.status)) pendingOrders += 1;
      else if (FAILED_ORDER_STATUSES.includes(order.status)) failedOrders += 1;

      const totalStr = fromDecimal128(order.totalAmount);
      const refundedStr = fromDecimal128(order.refundedAmount);

      if (REVENUE_ORDER_STATUSES.includes(order.status)) {
        grossRevenueUsdt = addUsdt(grossRevenueUsdt, totalStr);
        refundedUsdt = addUsdt(refundedUsdt, refundedStr);

        if (order.status === OrderStatus.COMPLETED || order.status === OrderStatus.PARTIALLY_REFUNDED) {
          const netQty = Math.max(0, order.quantity - (order.refundedQuantity ?? 0));
          const unitCost = order.unitCostPrice
            ? fromDecimal128(order.unitCostPrice)
            : (pkgCostMap.get(order.packageId.toString()) ?? '0.0000');
          estimatedCogsUsdt = addUsdt(estimatedCogsUsdt, multiplyUsdt(unitCost, netQty));
        }

        const dateKey = toUtcDateKey(new Date(order.createdAt));
        const bucket = dailyMap.get(dateKey);
        if (bucket) {
          bucket.salesUsdt = addUsdt(bucket.salesUsdt, subUsdt(totalStr, refundedStr));
          bucket.orderCount += 1;
        }
      }
    }

    let totalDepositsUsdt = '0.0000';
    for (const deposit of verifiedDeposits) {
      const credited = fromDecimal128(deposit.creditedAmount);
      totalDepositsUsdt = addUsdt(totalDepositsUsdt, credited);
      const dateKey = toUtcDateKey(new Date(deposit.createdAt));
      const bucket = dailyMap.get(dateKey);
      if (bucket) {
        bucket.depositsUsdt = addUsdt(bucket.depositsUsdt, credited);
      }
    }

    const netRevenueUsdt = subUsdt(grossRevenueUsdt, refundedUsdt);
    const netMarginUsdt = subUsdt(netRevenueUsdt, estimatedCogsUsdt);

    const recentActivity: OverviewActivityItem[] = [
      ...recentOrders.map((order) => ({
        id: order._id.toString(),
        kind: 'ORDER' as const,
        code: order.orderCode,
        status: order.status,
        amountUsdt: fromDecimal128(order.totalAmount),
        createdAt: new Date(order.createdAt).toISOString(),
      })),
      ...recentDeposits.map((deposit) => ({
        id: deposit._id.toString(),
        kind: 'DEPOSIT' as const,
        code: deposit.depositCode,
        status: deposit.status,
        amountUsdt:
          fromDecimal128(deposit.creditedAmount) !== '0.0000'
            ? fromDecimal128(deposit.creditedAmount)
            : fromDecimal128(deposit.requestedAmount),
        createdAt: new Date(deposit.createdAt).toISOString(),
      })),
    ]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, 8);

    return {
      days,
      kpis: {
        totalUsers,
        totalOrders: allOrders.length,
        completedOrders,
        pendingOrders,
        failedOrders,
        totalDepositsUsdt,
        grossRevenueUsdt,
        refundedUsdt,
        netRevenueUsdt,
        estimatedCogsUsdt,
        netMarginUsdt,
      },
      dailySeries: Array.from(dailyMap.values()),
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
