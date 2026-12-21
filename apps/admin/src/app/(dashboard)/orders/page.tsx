'use client';

import { compareUsdt, FulfillmentMode, OrderStatus, Permission, StaffRole } from '@dsdukan/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Search } from 'lucide-react';
import { useState } from 'react';
import { ManualCompleteModal } from '@/components/orders/manual-complete-modal';
import {
  fulfillmentModeBadgeVariant,
  OrderDetailDrawer,
  OrderDetailView,
  orderStatusBadgeVariant,
  OrderSummaryView,
} from '@/components/orders/order-detail-drawer';
import { ReassignOrderModal } from '@/components/orders/reassign-order-modal';
import { RefundOrderModal } from '@/components/orders/refund-order-modal';
import { RejectOrderModal } from '@/components/orders/reject-order-modal';
import { AccessDenied } from '@/components/ui/access-denied';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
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
import { usePermissions } from '@/lib/auth-context';
import { cn } from '@/lib/cn';

interface OrdersPageResponse {
  items: OrderSummaryView[];
  total: number;
  page: number;
  limit: number;
}

const REJECT_NO_REFUND_ROLES = new Set<StaffRole>([
  StaffRole.SUPER_ADMIN,
  StaffRole.MANAGER,
  StaffRole.FINANCE,
]);

export default function OrdersPage() {
  const { can, role } = usePermissions();
  const allowed = can(Permission.ORDERS_VIEW);
  const canRefund = can(Permission.ORDERS_REFUND);
  const canCompleteManual = can(Permission.ORDERS_FULFILL_MANUAL);
  const canReassignManual = can(Permission.ORDERS_FORCE_REASSIGN);
  const canListOrderBots =
    can(Permission.ORDER_BOTS_MANAGE) || can(Permission.FULFILLMENT_GROUPS_MANAGE);
  const canRejectNoRefund = Boolean(
    canRefund && role !== null && REJECT_NO_REFUND_ROLES.has(role),
  );
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [modeFilter, setModeFilter] = useState('');
  const [assignedBotFilter, setAssignedBotFilter] = useState('');
  const [page, setPage] = useState(1);

  const [detailOrderId, setDetailOrderId] = useState<string | null>(null);
  const [refundTarget, setRefundTarget] = useState<OrderDetailView | null>(null);
  const [rejectTarget, setRejectTarget] = useState<OrderDetailView | null>(null);
  const [completeTarget, setCompleteTarget] = useState<OrderDetailView | null>(null);
  const [reassignTarget, setReassignTarget] = useState<OrderDetailView | null>(null);

  const queryParams = new URLSearchParams({
    page: String(page),
    limit: '20',
  });
  if (search.trim()) queryParams.set('search', search.trim());
  if (statusFilter) queryParams.set('status', statusFilter);
  if (modeFilter) queryParams.set('fulfillmentMode', modeFilter);
  if (assignedBotFilter.trim()) queryParams.set('assignedOrderBotId', assignedBotFilter.trim());

  const ordersQuery = useQuery({
    queryKey: ['orders', search, statusFilter, modeFilter, assignedBotFilter, page],
    enabled: allowed,
    refetchInterval: 10_000,
    queryFn: () => apiFetch<OrdersPageResponse>(`/orders?${queryParams.toString()}`),
  });

  const orderBotsQuery = useQuery({
    queryKey: ['order-bots-filter'],
    enabled: allowed && canListOrderBots,
    queryFn: () =>
      apiFetch<{ items: Array<{ id: string; name: string; botUsername: string }> }>('/order-bots')
        .catch(() => ({ items: [] })),
  });

  if (!allowed) {
    return <AccessDenied requiredPermission={Permission.ORDERS_VIEW} />;
  }

  const orders = ordersQuery.data?.items ?? [];
  const total = ordersQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 20));

  const invalidateOrderData = (targetId?: string) => {
    void queryClient.invalidateQueries({ queryKey: ['orders'] });
    if (targetId) {
      void queryClient.invalidateQueries({ queryKey: ['order-detail', targetId] });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Orders & fulfillment</h1>
          <p className="mt-1 text-sm text-muted">
            Inspect customer orders, delivered stock items, timelines, and issue full or partial
            refunds.
          </p>
        </div>
        <div className="rounded-xl border border-border bg-surface px-3 py-1.5 text-xs text-muted">
          Total matched: <span className="font-mono font-semibold text-ink">{total}</span>
        </div>
      </div>

      <Card className="p-4">
        <div className="grid gap-3 md:grid-cols-12 md:items-center">
          <div className="relative md:col-span-5">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
            <Input
              aria-label="Search orders"
              placeholder="Search order code, Telegram ID, @username, product..."
              className="pl-9"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className="md:col-span-2">
            <Select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              {Object.values(OrderStatus).map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </Select>
          </div>

          <div className="md:col-span-2">
            <Select
              aria-label="Filter by fulfillment mode"
              value={modeFilter}
              onChange={(e) => {
                setModeFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All modes</option>
              {Object.values(FulfillmentMode).map((mode) => (
                <option key={mode} value={mode}>
                  {mode}
                </option>
              ))}
            </Select>
          </div>
          <div className="md:col-span-3">
            <Select
              aria-label="Filter by assigned Order Bot"
              value={assignedBotFilter}
              onChange={(e) => {
                setAssignedBotFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All Order Bots</option>
              {(orderBotsQuery.data?.items ?? []).map((bot) => (
                <option key={bot.id} value={bot.id}>
                  {bot.name} (@{bot.botUsername})
                </option>
              ))}
            </Select>
          </div>
        </div>
      </Card>

      <Card>
        {ordersQuery.isLoading ? (
          <div className="p-6 text-sm text-muted">Loading orders...</div>
        ) : ordersQuery.isError ? (
          <div className="p-6 text-sm text-rose-400">Failed to load orders.</div>
        ) : orders.length === 0 ? (
          <div className="p-6 text-sm text-muted">No matching orders found.</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Product / Package</TableHead>
                <TableHead>Amount</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.map((order) => {
                const hasRefunded =
                  compareUsdt(order.refundedAmount, '0') > 0 || order.refundedQuantity > 0;
                return (
                  <TableRow key={order.id}>
                    <TableCell>
                      <div className="space-y-1">
                        <p className="font-mono text-xs font-semibold text-ink">
                          {order.orderCode}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={fulfillmentModeBadgeVariant(order.fulfillmentMode)}>
                            {order.fulfillmentMode}
                          </Badge>
                          <span className="text-[11px] text-muted">
                            {new Date(order.createdAt).toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div>
                        <p className="text-xs font-medium text-ink">
                          {order.userUsername
                            ? `@${order.userUsername}`
                            : order.userTelegramId
                              ? `TG ${order.userTelegramId}`
                              : order.userId}
                        </p>
                        {order.userTelegramId && (
                          <p className="font-mono text-[11px] text-muted">
                            TG {order.userTelegramId}
                          </p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div>
                        <p className="text-xs font-medium text-ink">
                          {order.productName ?? order.productId}
                        </p>
                        <p className="font-mono text-[11px] tabular-nums text-muted">
                          {order.packageName ?? order.packageId} · {order.quantity} ×{' '}
                          {order.unitPrice} USDT
                        </p>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div>
                        <p className="font-mono text-xs font-semibold tabular-nums text-emerald-400">
                          {order.totalAmount} USDT
                        </p>
                        {hasRefunded && (
                          <p
                            className={cn(
                              'font-mono text-[11px] tabular-nums text-amber-400',
                            )}
                          >
                            Refunded {order.refundedAmount} ({order.refundedQuantity}/
                            {order.quantity})
                          </p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={orderStatusBadgeVariant(order.status)}>{order.status}</Badge>
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setDetailOrderId(order.id)}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Details
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted">
            <span>
              Page {page} of {totalPages}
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
      </Card>

      <OrderDetailDrawer
        orderId={detailOrderId}
        escapeDisabled={Boolean(refundTarget || rejectTarget || completeTarget || reassignTarget)}
        onClose={() => setDetailOrderId(null)}
        canRefund={canRefund}
        canCompleteManual={canCompleteManual}
        canReassignManual={canReassignManual}
        canRejectNoRefund={canRejectNoRefund}
        onOpenRefund={(order) => setRefundTarget(order)}
        onOpenReject={(order) => setRejectTarget(order)}
        onOpenManualComplete={(order) => setCompleteTarget(order)}
        onOpenReassign={(order) => setReassignTarget(order)}
      />

      <ManualCompleteModal
        open={Boolean(completeTarget)}
        onOpenChange={(open) => {
          if (!open) setCompleteTarget(null);
        }}
        order={completeTarget}
        onCompleted={() => invalidateOrderData(completeTarget?.id)}
      />

      <ReassignOrderModal
        open={Boolean(reassignTarget)}
        onOpenChange={(open) => {
          if (!open) setReassignTarget(null);
        }}
        order={reassignTarget}
        onReassigned={() => invalidateOrderData(reassignTarget?.id)}
      />

      <RefundOrderModal
        open={Boolean(refundTarget)}
        onOpenChange={(open) => {
          if (!open) setRefundTarget(null);
        }}
        order={refundTarget}
        onRefunded={() => invalidateOrderData(refundTarget?.id)}
      />

      <RejectOrderModal
        open={Boolean(rejectTarget)}
        onOpenChange={(open) => {
          if (!open) setRejectTarget(null);
        }}
        order={rejectTarget}
        onRejected={() => invalidateOrderData(rejectTarget?.id)}
      />
    </div>
  );
}
