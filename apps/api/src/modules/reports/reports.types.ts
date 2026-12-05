import { ReportType } from '@dsdukan/shared';

export interface OverviewDailyPoint {
  date: string;
  salesUsdt: string;
  depositsUsdt: string;
  orderCount: number;
}

export interface OverviewActivityItem {
  id: string;
  kind: 'ORDER' | 'DEPOSIT';
  code: string;
  status: string;
  amountUsdt: string;
  createdAt: string;
}

export interface OverviewAnalyticsView {
  days: 7 | 14 | 30;
  kpis: {
    totalUsers: number;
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
  };
  dailySeries: OverviewDailyPoint[];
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
