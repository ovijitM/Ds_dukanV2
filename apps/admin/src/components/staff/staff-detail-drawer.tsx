'use client';

import { compareUsdt, FulfillmentMode, OrderStatus } from '@dsdukan/shared';
import { useQuery } from '@tanstack/react-query';
import { Check, Copy, Search, ShoppingBag, UserCog, Wallet, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { StaffRow } from '@/components/staff/staff-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/cn';

export interface StaffOrderSummaryStats {
  totalProcessedOrders: number;
  completedOrders: number;
  inProgressOrders: number;
  refundedOrders: number;
  rejectedOrders: number;
  grossProcessedValueUsdt: string;
  netProcessedValueUsdt: string;
  refundedValueUsdt: string;
}

export interface StaffProcessedOrderView {
  id: string;
  orderCode: string;
  productName: string;
  packageName: string;
  customerDisplay: string;
  customerTelegramId: string | null;
  quantity: number;
  totalAmountUsdt: string;
  refundedAmountUsdt: string;
  netAmountUsdt: string;
  status: OrderStatus;
  fulfillmentMode: FulfillmentMode;
  claimedAt: string | null;
  processedAt: string;
  createdAt: string;
}

export interface StaffDetailView {
  staff: StaffRow;
  stats: StaffOrderSummaryStats;
  orders: {
    items: StaffProcessedOrderView[];
    total: number;
    page: number;
    limit: number;
  };
}

function formatUsdtAmount(raw: string | undefined): string {
  const num = Number(raw ?? 0);
  if (!Number.isFinite(num)) return '0.0000';
  return num.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function orderStatusBadgeVariant(
  status: OrderStatus,
): 'success' | 'warning' | 'danger' | 'info' | 'default' {
  switch (status) {
    case OrderStatus.COMPLETED:
      return 'success';
    case OrderStatus.IN_PROGRESS_MANUAL:
    case OrderStatus.PROCESSING_API:
      return 'info';
    case OrderStatus.QUEUED_MANUAL:
    case OrderStatus.PAID:
    case OrderStatus.PARTIALLY_REFUNDED:
      return 'warning';
    case OrderStatus.FAILED_PENDING_REFUND:
    case OrderStatus.REFUNDED:
    case OrderStatus.REJECTED_NO_REFUND:
      return 'danger';
    default:
      return 'default';
  }
}

interface StaffDetailDrawerProps {
  staffId: string | null;
  escapeDisabled?: boolean;
  onClose: () => void;
  onOpenEdit: (staff: StaffRow) => void;
}

export function StaffDetailDrawer({
  staffId,
  escapeDisabled = false,
  onClose,
  onOpenEdit,
}: StaffDetailDrawerProps) {
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  useEffect(() => {
    setStatusFilter('');
    setSearch('');
    setPage(1);
  }, [staffId]);

  useEffect(() => {
    if (!staffId || escapeDisabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [staffId, escapeDisabled, onClose]);

  const queryParams = new URLSearchParams({
    page: String(page),
    limit: '15',
  });
  if (statusFilter) queryParams.set('status', statusFilter);
  if (search.trim()) queryParams.set('search', search.trim());

  const detailQuery = useQuery({
    queryKey: ['staff-detail', staffId, statusFilter, search, page],
    enabled: Boolean(staffId),
    placeholderData: (previousData) =>
      previousData?.staff.id === staffId ? previousData : undefined,
    queryFn: () => apiFetch<StaffDetailView>(`/staff/${staffId}/details?${queryParams.toString()}`),
  });

  const handleCopy = async (code: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      }
      setCopiedCode(code);
      window.setTimeout(() => {
        setCopiedCode((curr) => (curr === code ? null : curr));
      }, 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  if (!staffId) return null;

  const detail = detailQuery.data;
  const staff = detail?.staff;
  const stats = detail?.stats;
  const orders = detail?.orders.items ?? [];
  const ordersTotal = detail?.orders.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(ordersTotal / 15));

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Staff details and processed orders"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-4xl flex-col border-l border-border bg-surface shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-base font-semibold text-ink">
                {staff ? staff.name : 'Loading staff details...'}
              </h3>
              {staff && <Badge variant="info">{staff.role}</Badge>}
              {staff && (
                <Badge variant={staff.isActive ? 'success' : 'danger'}>
                  {staff.isActive ? 'Active' : 'Disabled'}
                </Badge>
              )}
            </div>
            {staff && (
              <p className="mt-0.5 font-mono text-xs text-muted">
                {staff.email}
                {staff.telegramUserId ? ` · TG ${staff.telegramUserId}` : ' · No Telegram ID'}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2">
            {staff && (
              <Button size="sm" variant="outline" onClick={() => onOpenEdit(staff)}>
                <UserCog className="h-3.5 w-3.5" />
                Edit
              </Button>
            )}
            <button
              type="button"
              aria-label="Close staff details drawer"
              onClick={onClose}
              className="rounded-lg p-1 text-muted transition-colors hover:bg-slate-800 hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {detailQuery.isLoading ? (
            <div className="rounded-xl border border-border bg-[#0B1120] p-4 text-xs text-muted">
              Loading staff processing metrics...
            </div>
          ) : detailQuery.isError || !detail || !staff || !stats ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 p-4 text-xs text-rose-300">
              Unable to load staff details.
            </div>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-emerald-500/25 bg-[#0B1120] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Processed Value
                    </p>
                    <Wallet className="h-4 w-4 text-emerald-400" />
                  </div>
                  <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-emerald-400">
                    {formatUsdtAmount(stats.netProcessedValueUsdt)} USDT
                  </p>
                  <p className="mt-1 font-mono text-[11px] tabular-nums text-muted">
                    Gross {formatUsdtAmount(stats.grossProcessedValueUsdt)} · Refunded{' '}
                    {formatUsdtAmount(stats.refundedValueUsdt)}
                  </p>
                </div>

                <div className="rounded-xl border border-cyan-500/25 bg-[#0B1120] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Orders Processed
                    </p>
                    <ShoppingBag className="h-4 w-4 text-cyan-400" />
                  </div>
                  <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-cyan-400">
                    {stats.completedOrders}
                    <span className="ml-1.5 text-xs font-normal text-muted">completed</span>
                  </p>
                  <p className="mt-1 text-[11px] tabular-nums text-muted">
                    {stats.totalProcessedOrders} total ·{' '}
                    <span className="text-amber-300">{stats.inProgressOrders} active</span> ·{' '}
                    <span className="text-rose-400">
                      {stats.refundedOrders + stats.rejectedOrders} refunded/rejected
                    </span>
                  </p>
                </div>

                <div className="rounded-xl border border-border bg-[#0B1120] p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Refund Cap &amp; Activity
                  </p>
                  <p className="mt-1.5 font-mono text-lg font-semibold tabular-nums text-ink">
                    {staff.operatorAutoRefundCap
                      ? `${formatUsdtAmount(staff.operatorAutoRefundCap)} USDT`
                      : 'No cap'}
                  </p>
                  <p className="mt-1 text-[11px] text-muted">
                    Last login:{' '}
                    {staff.lastLoginAt ? formatShortTime(staff.lastLoginAt) : 'Never'}
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-ink">Processed Orders</h4>
                    <p className="text-xs text-muted">
                      Orders claimed, completed, refunded, or rejected by {staff.name} ({ordersTotal}{' '}
                      matched)
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative w-52">
                      <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
                      <Input
                        aria-label="Search processed order code"
                        placeholder="Search order code..."
                        className="h-9 pl-8 text-xs"
                        value={search}
                        onChange={(e) => {
                          setSearch(e.target.value);
                          setPage(1);
                        }}
                      />
                    </div>
                    <div className="w-48">
                      <Select
                        aria-label="Filter processed orders by status"
                        value={statusFilter}
                        onChange={(e) => {
                          setStatusFilter(e.target.value);
                          setPage(1);
                        }}
                      >
                        <option value="">All order statuses</option>
                        {Object.values(OrderStatus).map((status) => (
                          <option key={status} value={status}>
                            {status}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-border bg-[#0B1120]">
                  {orders.length === 0 ? (
                    <div className="p-5 text-xs text-muted">
                      No processed orders found for this staff member.
                    </div>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Order</TableHead>
                          <TableHead>Product / Package</TableHead>
                          <TableHead>Customer</TableHead>
                          <TableHead>Value</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Processed</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {orders.map((order) => {
                          const hasRefund = compareUsdt(order.refundedAmountUsdt, '0') > 0;
                          const isCopied = copiedCode === order.orderCode;
                          return (
                            <TableRow key={order.id}>
                              <TableCell className="whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <span className="font-mono text-xs font-semibold text-cyan-300">
                                    {order.orderCode}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Copy ${order.orderCode}`}
                                    onClick={() => void handleCopy(order.orderCode)}
                                    className="rounded p-0.5 text-slate-500 transition-colors hover:text-ink"
                                  >
                                    {isCopied ? (
                                      <Check className="h-3 w-3 text-emerald-400" />
                                    ) : (
                                      <Copy className="h-3 w-3" />
                                    )}
                                  </button>
                                </div>
                              </TableCell>

                              <TableCell>
                                <p className="text-xs font-medium text-ink">{order.productName}</p>
                                <p className="text-[11px] text-muted">
                                  {order.packageName} × {order.quantity}
                                </p>
                              </TableCell>

                              <TableCell>
                                <p className="text-xs font-medium text-ink">
                                  {order.customerDisplay}
                                </p>
                                {order.customerTelegramId && (
                                  <p className="font-mono text-[10px] text-muted">
                                    TG {order.customerTelegramId}
                                  </p>
                                )}
                              </TableCell>

                              <TableCell className="whitespace-nowrap">
                                <p
                                  className={cn(
                                    'font-mono text-xs font-semibold tabular-nums',
                                    order.status === OrderStatus.REFUNDED ||
                                      order.status === OrderStatus.REJECTED_NO_REFUND
                                      ? 'text-slate-400'
                                      : 'text-emerald-400',
                                  )}
                                >
                                  {formatUsdtAmount(order.netAmountUsdt)} USDT
                                </p>
                                {hasRefund && (
                                  <p className="font-mono text-[10px] tabular-nums text-rose-400">
                                    Refunded {formatUsdtAmount(order.refundedAmountUsdt)}
                                  </p>
                                )}
                              </TableCell>

                              <TableCell className="whitespace-nowrap">
                                <Badge variant={orderStatusBadgeVariant(order.status)}>
                                  {order.status}
                                </Badge>
                              </TableCell>

                              <TableCell className="whitespace-nowrap text-xs text-muted">
                                {formatShortTime(order.processedAt)}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  )}
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center justify-between text-xs text-muted">
                    <span>
                      Page {page} of {totalPages} ({ordersTotal} orders)
                    </span>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        Previous
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={page >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
