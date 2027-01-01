'use client';

import { compareUsdt, Permission, UserStatus } from '@dsdukan/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Search, ShieldBan, ShoppingBag, Wallet } from 'lucide-react';
import { useState } from 'react';
import { AccessDenied } from '@/components/ui/access-denied';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { BalanceAdjustmentModal } from '@/components/users/balance-adjustment-modal';
import {
  formatUserDisplayName,
  UserDetailDrawer,
  userStatusBadgeVariant,
  UserView,
} from '@/components/users/user-detail-drawer';
import { UserStatusModal } from '@/components/users/user-status-modal';
import { apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';
import { cn } from '@/lib/cn';

interface UsersSummaryView {
  totalWalletBalanceUsdt: string;
  totalCustomerSpendUsdt: string;
  totalUsersCount: number;
  fundedUsersCount: number;
  negativeBalanceUsersCount: number;
  completedOrdersCount: number;
  spendingUsersCount: number;
}

interface UsersPageResponse {
  items: UserView[];
  total: number;
  page: number;
  limit: number;
  summary?: UsersSummaryView;
}

function formatUsdtSummary(value: string | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return '0.0000';
  return num.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
}

export default function UsersPage() {
  const { can, canAny } = usePermissions();
  const allowed = canAny([Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE]);
  const canAdjustBalance = can(Permission.WALLET_ADJUST_BALANCE);
  const canRestrict = can(Permission.USERS_RESTRICT);
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [negativeBalanceOnly, setNegativeBalanceOnly] = useState(false);
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);

  const [detailUserId, setDetailUserId] = useState<string | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<UserView | null>(null);
  const [statusTarget, setStatusTarget] = useState<UserView | null>(null);

  const queryParams = new URLSearchParams({
    page: String(page),
    limit: '20',
  });
  if (search.trim()) queryParams.set('search', search.trim());
  if (statusFilter) queryParams.set('status', statusFilter);
  if (negativeBalanceOnly) queryParams.set('negativeBalanceOnly', 'true');
  if (sort !== 'newest') queryParams.set('sort', sort);

  const usersQuery = useQuery({
    queryKey: ['users', search, statusFilter, negativeBalanceOnly, sort, page],
    enabled: allowed,
    queryFn: () => apiFetch<UsersPageResponse>(`/users?${queryParams.toString()}`),
  });

  if (!allowed) {
    return (
      <AccessDenied
        requiredPermission={`${Permission.USERS_VIEW} or ${Permission.WALLET_ADJUST_BALANCE}`}
      />
    );
  }

  const users = usersQuery.data?.items ?? [];
  const total = usersQuery.data?.total ?? 0;
  const summary = usersQuery.data?.summary;
  const isTotalWalletNegative = summary ? compareUsdt(summary.totalWalletBalanceUsdt, '0') < 0 : false;
  const totalPages = Math.max(1, Math.ceil(total / 20));

  const invalidateUserData = (targetId?: string) => {
    void queryClient.invalidateQueries({ queryKey: ['users'] });
    if (targetId) {
      void queryClient.invalidateQueries({ queryKey: ['user-detail', targetId] });
      void queryClient.invalidateQueries({ queryKey: ['wallet-transactions', targetId] });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Customers & wallets</h1>
          <p className="mt-1 text-sm text-muted">
            Inspect Telegram user accounts, USDT balances, wallet ledgers, and restriction controls.
          </p>
        </div>
        <div className="rounded-xl border border-border bg-surface px-3 py-1.5 text-xs text-muted">
          Total matched: <span className="font-mono font-semibold text-ink">{total}</span>
        </div>
      </div>

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
        <Card
          className={cn(
            'transition-colors',
            isTotalWalletNegative
              ? 'border-rose-500/30 hover:border-rose-500/50'
              : 'border-emerald-500/25 hover:border-emerald-500/50',
          )}
        >
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Total Customer Wallet Remaining
                </p>
                <p
                  className={cn(
                    'pt-0.5 font-mono text-2xl font-bold tabular-nums',
                    isTotalWalletNegative ? 'text-rose-400' : 'text-emerald-400',
                  )}
                >
                  {summary ? `${formatUsdtSummary(summary.totalWalletBalanceUsdt)} USDT` : '—'}
                </p>
              </div>
              <span
                className={cn(
                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border',
                  isTotalWalletNegative
                    ? 'border-rose-500/30 bg-rose-500/15 text-rose-400'
                    : 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400',
                )}
              >
                <Wallet className="h-4 w-4" />
              </span>
            </div>
            <p className="mt-3 text-[11px] tabular-nums text-muted">
              {summary ? (
                <>
                  <span className="text-emerald-400">{summary.fundedUsersCount} funded</span> ·{' '}
                  <span
                    className={cn(
                      summary.negativeBalanceUsersCount > 0 ? 'text-rose-400' : 'text-muted',
                    )}
                  >
                    {summary.negativeBalanceUsersCount} negative
                  </span>{' '}
                  · {summary.totalUsersCount} total customers
                </>
              ) : (
                'All customer wallet balances combined'
              )}
            </p>
          </CardContent>
        </Card>

        <Card className="border-cyan-500/25 transition-colors hover:border-cyan-500/50">
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Total Customer Spend
                </p>
                <p className="pt-0.5 font-mono text-2xl font-bold tabular-nums text-cyan-400">
                  {summary ? `${formatUsdtSummary(summary.totalCustomerSpendUsdt)} USDT` : '—'}
                </p>
              </div>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/15 text-cyan-400">
                <ShoppingBag className="h-4 w-4" />
              </span>
            </div>
            <p className="mt-3 text-[11px] tabular-nums text-muted">
              {summary ? (
                <>
                  <span className="text-cyan-300">{summary.completedOrdersCount}</span> completed{' '}
                  {summary.completedOrdersCount === 1 ? 'order' : 'orders'} ·{' '}
                  <span className="text-ink">{summary.spendingUsersCount}</span> active{' '}
                  {summary.spendingUsersCount === 1 ? 'buyer' : 'buyers'} (net of refunds)
                </>
              ) : (
                'All-time customer net spend across completed orders'
              )}
            </p>
          </CardContent>
        </Card>
      </section>

      <Card className="p-4">
        <div className="grid gap-3 md:grid-cols-12 md:items-center">
          <div className="relative md:col-span-4">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
            <Input
              aria-label="Search customers"
              placeholder="Search Telegram ID, @username, name, referral code..."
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
              {Object.values(UserStatus).map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </Select>
          </div>

          <div className="md:col-span-3">
            <Select
              aria-label="Sort customers"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(1);
              }}
            >
              <option value="newest">Newest first</option>
              <option value="balance_desc">Wallet balance: high to low</option>
              <option value="balance_asc">Wallet balance: low to high</option>
            </Select>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-border bg-[#0B1120] px-3 py-2 md:col-span-3">
            <span className="text-xs font-medium text-ink">Negative balance only</span>
            <Switch
              aria-label="Negative balance only"
              checked={negativeBalanceOnly}
              onCheckedChange={(checked) => {
                setNegativeBalanceOnly(checked);
                setPage(1);
              }}
            />
          </div>
        </div>
      </Card>

      <Card>
        {usersQuery.isLoading ? (
          <div className="p-6 text-sm text-muted">Loading customers...</div>
        ) : usersQuery.isError ? (
          <div className="p-6 text-sm text-rose-400">Failed to load customer directory.</div>
        ) : users.length === 0 ? (
          <div className="p-6 text-sm text-muted">No matching customers found.</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Wallet Balance</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Referral</TableHead>
                <TableHead>Last Active</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((user) => {
                const isNegative = compareUsdt(user.walletBalance, '0') < 0;
                return (
                  <TableRow key={user.id}>
                    <TableCell>
                      <div>
                        <p className="font-medium text-ink">{formatUserDisplayName(user)}</p>
                        <p className="font-mono text-xs text-muted">
                          {user.telegramId}
                          {user.username ? ` · @${user.username}` : ''}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            'font-mono text-xs font-semibold tabular-nums',
                            isNegative ? 'text-rose-400' : 'text-emerald-400',
                          )}
                        >
                          {user.walletBalance} USDT
                        </span>
                        {isNegative && <Badge variant="danger">Negative</Badge>}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="space-y-1">
                        <Badge variant={userStatusBadgeVariant(user.status)}>{user.status}</Badge>
                        {user.restrictionReason && (
                          <p className="max-w-[180px] truncate text-[11px] text-amber-300/90">
                            {user.restrictionReason}
                          </p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div>
                        <p className="font-mono text-xs text-ink">{user.referralCode}</p>
                        <p className="font-mono text-[11px] tabular-nums text-muted">
                          {user.referralStats.qualifiedReferred ?? 0} ok /{' '}
                          {user.referralStats.totalReferred} refs · {user.referralStats.totalEarned}{' '}
                          USDT
                        </p>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted">
                      {new Date(user.lastActiveAt).toLocaleString()}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setDetailUserId(user.id)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Details
                        </Button>
                        {canAdjustBalance && (
                          <Button
                            size="sm"
                            onClick={() => setAdjustTarget(user)}
                          >
                            <Wallet className="h-3.5 w-3.5" />
                            Adjust Balance
                          </Button>
                        )}
                        {canRestrict && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setStatusTarget(user)}
                          >
                            <ShieldBan className="h-3.5 w-3.5" />
                            Change Status
                          </Button>
                        )}
                      </div>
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

      <UserDetailDrawer
        userId={detailUserId}
        escapeDisabled={Boolean(adjustTarget || statusTarget)}
        onClose={() => setDetailUserId(null)}
        canAdjustBalance={canAdjustBalance}
        canRestrict={canRestrict}
        onOpenAdjust={(user) => setAdjustTarget(user)}
        onOpenStatus={(user) => setStatusTarget(user)}
      />

      <BalanceAdjustmentModal
        open={Boolean(adjustTarget)}
        onOpenChange={(open) => {
          if (!open) setAdjustTarget(null);
        }}
        user={adjustTarget}
        onAdjusted={() => invalidateUserData(adjustTarget?.id)}
      />

      <UserStatusModal
        open={Boolean(statusTarget)}
        onOpenChange={(open) => {
          if (!open) setStatusTarget(null);
        }}
        user={statusTarget}
        onUpdated={() => invalidateUserData(statusTarget?.id)}
      />
    </div>
  );
}
