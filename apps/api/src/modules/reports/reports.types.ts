import { DepositMethod, OverviewRange, ReportType } from '@dsdukan/shared';

export interface OverviewDailyPoint {
  date: string;
  salesUsdt: string;
  profitUsdt: string;
  depositsUsdt: string;
  orderCount: number;
  completedCount: number;
  pendingCount: number;
  failedCount: number;
}

export interface OverviewActivityItem {
  id: string;
  kind: 'ORDER' | 'DEPOSIT';
  code: string;
  label: string;
  status: string;
  amountUsdt: string;
  createdAt: string;
}

export interface OverviewDepositMethodSplit {
  method: DepositMethod;
  label: string;
  amountUsdt: string;
  count: number;
}

export interface OverviewTopProductItem {
  productId: string;
  productName: string;
  ordersCount: number;
  netRevenueUsdt: string;
  profitUsdt: string;
}

export interface OverviewStockAlertItem {
  packageId: string;
  productId: string;
  productName: string;
  packageName: string;
  regionLabel: string | null;
  stockCountCached: number;
  priceUsdt: string;
  severity: 'OUT_OF_STOCK' | 'LOW_STOCK';
}

export interface OverviewAnalyticsView {
  days: 7 | 14 | 30;
  range: OverviewRange;
  includeFinancials: boolean;
  generatedAt: string;
  kpis: {
    totalUsers: number;
    newUsersInRange: number;
    totalOrders: number;
    completedOrders: number;
    pendingOrders: number;
    failedOrders: number;
    totalDepositsUsdt: string;
    grossRevenueUsdt: string;
    refundedUsdt: string;
    netRevenueUsdt: string;
    estimatedCogsUsdt: string;
    netMarginUsdt: string;
    referralCommissionsUsdt: string;
    trueNetProfitUsdt: string;
    profitMarginPct: number;
    averageOrderValueUsdt: string;
    deltas: {
      netRevenuePct: number | null;
      trueNetProfitPct: number | null;
      totalDepositsPct: number | null;
      totalOrdersPct: number | null;
    };
  };
  dailySeries: OverviewDailyPoint[];
  statusBreakdown: {
    completed: number;
    inProgress: number;
    queued: number;
    failed: number;
    refunded: number;
  };
  fulfillmentBreakdown: {
    autoStock: { count: number; revenueUsdt: string };
    manualGroup: { count: number; revenueUsdt: string };
    autoApi: { count: number; revenueUsdt: string };
  };
  depositMethods: OverviewDepositMethodSplit[];
  topProducts: OverviewTopProductItem[];
  stockHealth: {
    lowStockThreshold: number;
    totalAutoStockPackages: number;
    totalAvailableUnits: number;
    healthyCount: number;
    lowStockCount: number;
    outOfStockCount: number;
    alerts: OverviewStockAlertItem[];
  };
  operations: {
    queuedManualOrders: number;
    inProgressManualOrders: number;
    slaWarnedOrders: number;
    pendingDepositExceptions: number;
    openSupportTickets: number;
    totalOrderBots: number;
    activeOrderBots: number;
    errorOrderBots: number;
    activeFulfillmentGroups: number;
    totalFulfillmentGroups: number;
  };
  recentActivity: OverviewActivityItem[];
}

export interface ReportColumnDef {
  key: string;
  label: string;
  numeric?: boolean;
}

export interface ReportPageResult {
  type: ReportType;
  summary: Record<string, string | number>;
  columns: ReportColumnDef[];
  items: Record<string, string | number | null>[];
  total: number;
  page: number;
  limit: number;
}
