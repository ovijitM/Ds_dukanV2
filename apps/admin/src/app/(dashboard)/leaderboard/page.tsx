'use client';

import { compareUsdt, Permission, UserStatus } from '@dsdukan/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crown,
  DollarSign,
  ExternalLink,
  Eye,
  Flame,
  Gamepad2,
  RefreshCw,
  Search,
  ShoppingBag,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import { useMemo, useState } from 'react';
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
import { BalanceAdjustmentModal } from '@/components/users/balance-adjustment-modal';
import {
  formatUserDisplayName,
  UserDetailDrawer,
  UserView,
} from '@/components/users/user-detail-drawer';
import { UserStatusModal } from '@/components/users/user-status-modal';
import { apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';
import { cn } from '@/lib/cn';

interface MonthlyLeaderboardSummary {
  month: string;
  totalCustomers: number;
  vipCustomers: number;
  totalRevenueUsdt: string;
  totalProfitUsdt: string;
  totalReferralCommissionUsdt?: string;
  fulfilledOrders: number;
  monthlyAvgUsdt: string;
}

interface MonthlyLeaderboardEntry {
  rank: number;
  userId: string;
  telegramId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  status: UserStatus;
  isVip: boolean;
  totalSpentUsdt: string;
  netProfitUsdt: string;
  referralCommissionUsdt?: string;
  totalOrders: number;
  completedOrders: number;
  accountUids: string[];
  latestUid: string | null;
  lastOrderAt: string;
}

interface MonthlyLeaderboardResponse {
  month: string;
  summary: MonthlyLeaderboardSummary;
  topThree: MonthlyLeaderboardEntry[];
  items: MonthlyLeaderboardEntry[];
}

type LeaderboardFilter = 'all' | 'top' | 'vip';
type LeaderboardSort = 'spent' | 'orders' | 'profit' | 'recent';

function getCurrentMonthKey(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

function shiftMonthKey(monthKey: string, delta: number): string {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1;
  const date = new Date(Date.UTC(year, monthIdx + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabel(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const date = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, 1));
  return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function formatShortDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatUsdtDisplay(value: string): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return value;
  return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}

function getInitial(entry: MonthlyLeaderboardEntry): string {
  const name = formatUserDisplayName(entry).replace(/^@/, '').trim();
  return (name[0] ?? 'U').toUpperCase();
}

const PODIUM_STYLES = [
  {
    card: 'border-amber-500/40 bg-gradient-to-br from-amber-500/[0.12] via-[#111827] to-[#0B1120]',
    badge: 'border-amber-400/50 bg-amber-500/20 text-amber-300',
    ring: 'bg-amber-500/20 text-amber-300 border-amber-400/40',
  },
  {
    card: 'border-slate-400/35 bg-gradient-to-br from-slate-300/[0.09] via-[#111827] to-[#0B1120]',
    badge: 'border-slate-400/45 bg-slate-400/15 text-slate-200',
    ring: 'bg-slate-400/20 text-slate-200 border-slate-400/40',
  },
  {
    card: 'border-orange-500/35 bg-gradient-to-br from-orange-500/[0.11] via-[#111827] to-[#0B1120]',
    badge: 'border-orange-400/45 bg-orange-500/20 text-orange-300',
    ring: 'bg-orange-500/20 text-orange-300 border-orange-400/40',
  },
] as const;

export default function LeaderboardPage() {
  const { can, canAny } = usePermissions();
  const allowed = canAny([Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE]);
  const canAdjustBalance = can(Permission.WALLET_ADJUST_BALANCE);
  const canRestrict = can(Permission.USERS_RESTRICT);
  const canManageVip = canAny([Permission.USERS_RESTRICT, Permission.WALLET_ADJUST_BALANCE]);
  const queryClient = useQueryClient();

  const currentMonth = getCurrentMonthKey();
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [search, setSearch] = useState('');
  const [filterTab, setFilterTab] = useState<LeaderboardFilter>('all');
  const [sortBy, setSortBy] = useState<LeaderboardSort>('spent');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [detailUserId, setDetailUserId] = useState<string | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<UserView | null>(null);
  const [statusTarget, setStatusTarget] = useState<UserView | null>(null);

  const leaderboardQuery = useQuery({
    queryKey: ['users-leaderboard', selectedMonth],
    enabled: allowed,
    queryFn: () =>
      apiFetch<MonthlyLeaderboardResponse>(
        `/users/leaderboard?month=${encodeURIComponent(selectedMonth)}`,
      ),
  });

  const vipMutation = useMutation({
    mutationFn: ({ userId, isVip }: { userId: string; isVip: boolean }) =>
      apiFetch<UserView>(`/users/${userId}/vip`, {
        method: 'PATCH',
        body: JSON.stringify({ isVip }),
      }),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['users-leaderboard'] });
      void queryClient.invalidateQueries({ queryKey: ['user-detail', vars.userId] });
      void queryClient.invalidateQueries({ queryKey: ['users'] });
    },
  });

  const handleCopy = async (key: string, value: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      }
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 1400);
    } catch {
      // ignore clipboard errors
    }
  };

  const summary = leaderboardQuery.data?.summary ?? {
    month: selectedMonth,
    totalCustomers: 0,
    vipCustomers: 0,
    totalRevenueUsdt: '0.0000',
    totalProfitUsdt: '0.0000',
    fulfilledOrders: 0,
    monthlyAvgUsdt: '0.0000',
  };
  const topThree = leaderboardQuery.data?.topThree ?? [];
  const allItems = leaderboardQuery.data?.items ?? [];

  const filteredItems = useMemo(() => {
    const needle = search.trim().toLowerCase();
    let list = allItems;

    if (filterTab === 'vip') {
      list = list.filter((item) => item.isVip);
    } else if (filterTab === 'top') {
      list = list.slice(0, 10);
    }

    if (needle) {
      list = list.filter((item) => {
        const displayName = formatUserDisplayName(item).toLowerCase();
        return (
          displayName.includes(needle) ||
          item.telegramId.toLowerCase().includes(needle) ||
          (item.username?.toLowerCase().includes(needle) ?? false) ||
          item.accountUids.some((uid) => uid.toLowerCase().includes(needle))
        );
      });
    }

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'orders') {
        if (b.completedOrders !== a.completedOrders) return b.completedOrders - a.completedOrders;
        return Number(b.totalSpentUsdt) - Number(a.totalSpentUsdt);
      }
      if (sortBy === 'profit') {
        const diff = Number(b.netProfitUsdt) - Number(a.netProfitUsdt);
        if (Math.abs(diff) > 0.00001) return diff;
        return Number(b.totalSpentUsdt) - Number(a.totalSpentUsdt);
      }
      if (sortBy === 'recent') {
        return new Date(b.lastOrderAt).getTime() - new Date(a.lastOrderAt).getTime();
      }
      return a.rank - b.rank;
    });
    return sorted;
  }, [allItems, filterTab, search, sortBy]);

  if (!allowed) {
    return (
      <AccessDenied
        requiredPermission={`${Permission.USERS_VIEW} or ${Permission.WALLET_ADJUST_BALANCE}`}
      />
    );
  }

  const isCurrentMonth = selectedMonth >= currentMonth;

  const invalidateUserData = (targetId?: string) => {
    void queryClient.invalidateQueries({ queryKey: ['users-leaderboard'] });
    void queryClient.invalidateQueries({ queryKey: ['users'] });
    if (targetId) {
      void queryClient.invalidateQueries({ queryKey: ['user-detail', targetId] });
      void queryClient.invalidateQueries({ queryKey: ['wallet-transactions', targetId] });
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Header + Month Picker */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/35 bg-gradient-to-br from-amber-400/25 to-amber-600/15 text-amber-300 shadow-[0_0_24px_-8px_rgba(245,158,11,0.75)]">
            <Trophy className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-ink">Customer Leaderboard</h1>
            <p className="text-xs text-muted">Ranked by this month&apos;s completed purchases</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-xl border border-border bg-surface p-1">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => setSelectedMonth((m) => shiftMonthKey(m, -1))}
              className="rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-surfaceElevated hover:text-ink"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-1.5 px-3 text-xs font-medium text-ink">
              <Calendar className="h-3.5 w-3.5 text-amber-400" />
              <span className="min-w-[110px] text-center">{formatMonthLabel(selectedMonth)}</span>
            </div>
            <button
              type="button"
              aria-label="Next month"
              disabled={isCurrentMonth}
              onClick={() => setSelectedMonth((m) => shiftMonthKey(m, 1))}
              className="rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-surfaceElevated hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => void leaderboardQuery.refetch()}
            disabled={leaderboardQuery.isFetching}
          >
            <RefreshCw
              className={cn('h-3.5 w-3.5', leaderboardQuery.isFetching && 'animate-spin')}
            />
            Refresh
          </Button>
        </div>
      </div>

      {/* Top 4 KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Customers
            </p>
            <Users className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-ink">
            {summary.totalCustomers}
          </p>
          <p className="mt-1 text-xs text-muted">{summary.vipCustomers} VIP members</p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Total Revenue
            </p>
            <DollarSign className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-emerald-400">
            {formatUsdtDisplay(summary.totalRevenueUsdt)}{' '}
            <span className="text-sm font-semibold">USDT</span>
          </p>
          <p className="mt-1 font-mono text-xs tabular-nums text-cyan-300/90">
            Net Profit: {formatUsdtDisplay(summary.totalProfitUsdt)} USDT
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Fulfilled Orders
            </p>
            <ShoppingBag className="h-4 w-4 text-cyan-400" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-ink">
            {summary.fulfilledOrders}
          </p>
          <p className="mt-1 text-xs text-muted">Delivered orders</p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Monthly Avg
            </p>
            <Sparkles className="h-4 w-4 text-amber-400" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-amber-300">
            {formatUsdtDisplay(summary.monthlyAvgUsdt)}{' '}
            <span className="text-sm font-semibold">USDT</span>
          </p>
          <p className="mt-1 text-xs text-muted">Average spent this month</p>
        </Card>
      </div>

      {/* Top 3 Podium Cards */}
      {topThree.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-3">
          {topThree.map((entry, idx) => {
            const style = PODIUM_STYLES[idx] ?? PODIUM_STYLES[2];
            const uidCopyKey = `podium:${entry.userId}`;
            const profitCmp = compareUsdt(entry.netProfitUsdt, '0');
            return (
              <div
                key={entry.userId}
                className={cn(
                  'flex flex-col justify-between rounded-2xl border p-4 shadow-lg transition-colors',
                  style.card,
                )}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={cn(
                          'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border font-mono text-sm font-bold',
                          style.badge,
                        )}
                      >
                        #{entry.rank}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-sm font-semibold text-ink">
                            {formatUserDisplayName(entry)}
                          </p>
                          {entry.isVip && (
                            <Crown className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          )}
                        </div>
                        <p className="truncate font-mono text-xs text-muted">
                          {entry.username ? `@${entry.username} · ` : ''}TG {entry.telegramId}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`View details for ${formatUserDisplayName(entry)}`}
                      onClick={() => setDetailUserId(entry.userId)}
                      className="h-7 px-2 text-xs"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </Button>
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/5 pt-3.5">
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                        Total Spent
                      </p>
                      <p className="mt-1 font-mono text-sm font-bold tabular-nums text-emerald-400">
                        {formatUsdtDisplay(entry.totalSpentUsdt)} USDT
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                        Orders
                      </p>
                      <p className="mt-1 font-mono text-sm font-bold tabular-nums text-ink">
                        {entry.completedOrders}
                        {entry.totalOrders > entry.completedOrders && (
                          <span className="text-[11px] font-normal text-muted">
                            /{entry.totalOrders}
                          </span>
                        )}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                        Net Profit
                      </p>
                      <p
                        className={cn(
                          'mt-1 font-mono text-sm font-bold tabular-nums',
                          profitCmp > 0
                            ? 'text-cyan-300'
                            : profitCmp < 0
                              ? 'text-rose-400'
                              : 'text-slate-300',
                        )}
                      >
                        {formatUsdtDisplay(entry.netProfitUsdt)} USDT
                      </p>
                    </div>
                  </div>
                </div>

                <div className="mt-3.5 flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0B1120]/80 px-3 py-2 text-xs">
                  <div className="flex min-w-0 items-center gap-1.5 text-muted">
                    <Gamepad2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    <span className="shrink-0 text-[11px]">Latest Account/UID:</span>
                    <span className="truncate font-mono text-ink">
                      {entry.latestUid ?? '—'}
                    </span>
                  </div>
                  {entry.latestUid && (
                    <button
                      type="button"
                      aria-label={`Copy UID ${entry.latestUid}`}
                      onClick={() => void handleCopy(uidCopyKey, entry.latestUid!)}
                      className="shrink-0 rounded p-1 text-muted transition-colors hover:bg-slate-800 hover:text-ink"
                    >
                      {copiedKey === uidCopyKey ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Search, Filter Tabs & Sort Bar */}
      <Card className="p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
            <Input
              aria-label="Search leaderboard"
              placeholder="Search name, @username, Telegram ID, UID..."
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-xl border border-border bg-[#0B1120] p-1 text-xs">
              <button
                type="button"
                onClick={() => setFilterTab('all')}
                className={cn(
                  'rounded-lg px-3 py-1.5 font-medium transition-colors',
                  filterTab === 'all'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-300 hover:text-ink',
                )}
              >
                All ({summary.totalCustomers})
              </button>
              <button
                type="button"
                onClick={() => setFilterTab('top')}
                className={cn(
                  'inline-flex items-center gap-1 rounded-lg px-3 py-1.5 font-medium transition-colors',
                  filterTab === 'top'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-300 hover:text-ink',
                )}
              >
                <Flame className="h-3.5 w-3.5 text-orange-400" />
                Top Spenders
              </button>
              <button
                type="button"
                onClick={() => setFilterTab('vip')}
                className={cn(
                  'inline-flex items-center gap-1 rounded-lg px-3 py-1.5 font-medium transition-colors',
                  filterTab === 'vip'
                    ? 'bg-amber-400 text-slate-950'
                    : 'text-slate-300 hover:text-ink',
                )}
              >
                <Crown className="h-3.5 w-3.5 text-amber-400" />
                VIP ({summary.vipCustomers})
              </button>
            </div>

            <div className="w-44">
              <Select
                aria-label="Sort leaderboard"
                searchable={false}
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as LeaderboardSort)}
              >
                <option value="spent">Highest Spent</option>
                <option value="orders">Most Orders</option>
                <option value="profit">Highest Profit</option>
                <option value="recent">Most Recent</option>
              </Select>
            </div>
          </div>
        </div>
      </Card>

      {/* Rankings Table */}
      <Card>
        {leaderboardQuery.isLoading ? (
          <div className="p-6 text-sm text-muted">Loading monthly leaderboard...</div>
        ) : leaderboardQuery.isError ? (
          <div className="p-6 text-sm text-rose-400">Failed to load customer leaderboard.</div>
        ) : filteredItems.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted">
            No customer orders found for {formatMonthLabel(selectedMonth)}
            {search.trim() ? ` matching "${search.trim()}"` : ''}.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Rank</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Tier</TableHead>
                <TableHead>Total Spent</TableHead>
                <TableHead>Profit</TableHead>
                <TableHead>Ref Commission</TableHead>
                <TableHead>Orders</TableHead>
                <TableHead>Account / UIDs</TableHead>
                <TableHead>Last Order</TableHead>
                <TableHead>Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredItems.map((entry) => {
                const rankBadgeClass =
                  entry.rank === 1
                    ? 'border-amber-400/50 bg-amber-500/20 text-amber-300'
                    : entry.rank === 2
                      ? 'border-slate-400/45 bg-slate-400/15 text-slate-200'
                      : entry.rank === 3
                        ? 'border-orange-400/45 bg-orange-500/20 text-orange-300'
                        : 'border-border bg-[#0B1120] text-slate-400';

                const visibleUids = entry.accountUids.slice(0, 2);
                const extraUidCount = Math.max(0, entry.accountUids.length - visibleUids.length);
                const profitCmp = compareUsdt(entry.netProfitUsdt, '0');
                const tgCopyKey = `tg:${entry.userId}`;

                return (
                  <TableRow key={entry.userId}>
                    <TableCell>
                      <span
                        className={cn(
                          'inline-flex h-7 w-7 items-center justify-center rounded-full border font-mono text-xs font-bold',
                          rankBadgeClass,
                        )}
                      >
                        {entry.rank}
                      </span>
                    </TableCell>

                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-surfaceElevated text-xs font-semibold text-ink">
                          {getInitial(entry)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-medium text-ink">
                            {formatUserDisplayName(entry)}
                          </p>
                          <div className="flex items-center gap-1.5 font-mono text-[11px] text-muted">
                            <span>
                              {entry.username ? `@${entry.username}` : `TG ${entry.telegramId}`}
                            </span>
                            <button
                              type="button"
                              aria-label={`Copy Telegram ID ${entry.telegramId}`}
                              onClick={() => void handleCopy(tgCopyKey, entry.telegramId)}
                              className="text-slate-500 transition-colors hover:text-ink"
                            >
                              {copiedKey === tgCopyKey ? (
                                <Check className="h-3 w-3 text-emerald-400" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    </TableCell>

                    <TableCell>
                      {canManageVip ? (
                        <div className="w-28">
                          <Select
                            aria-label={`Loyalty tier for ${formatUserDisplayName(entry)}`}
                            searchable={false}
                            disabled={vipMutation.isPending}
                            value={entry.isVip ? 'VIP' : 'REGULAR'}
                            onChange={(e) =>
                              vipMutation.mutate({
                                userId: entry.userId,
                                isVip: e.target.value === 'VIP',
                              })
                            }
                            className="h-8 text-xs"
                          >
                            <option value="REGULAR">REGULAR</option>
                            <option value="VIP">VIP</option>
                          </Select>
                        </div>
                      ) : (
                        <Badge variant={entry.isVip ? 'warning' : 'default'}>
                          {entry.isVip ? 'VIP' : 'REGULAR'}
                        </Badge>
                      )}
                    </TableCell>

                    <TableCell>
                      <span className="whitespace-nowrap font-mono text-xs font-semibold tabular-nums text-emerald-400">
                        {formatUsdtDisplay(entry.totalSpentUsdt)} USDT
                      </span>
                    </TableCell>

                    <TableCell>
                      <span
                        className={cn(
                          'whitespace-nowrap font-mono text-xs font-semibold tabular-nums',
                          profitCmp > 0
                            ? 'text-cyan-300'
                            : profitCmp < 0
                              ? 'text-rose-400'
                              : 'text-slate-400',
                        )}
                      >
                        {formatUsdtDisplay(entry.netProfitUsdt)} USDT
                      </span>
                    </TableCell>

                    <TableCell>
                      {compareUsdt(entry.referralCommissionUsdt ?? '0', '0') > 0 ? (
                        <span className="whitespace-nowrap font-mono text-xs font-semibold tabular-nums text-rose-400">
                          -{formatUsdtDisplay(entry.referralCommissionUsdt ?? '0')} USDT
                        </span>
                      ) : (
                        <span className="whitespace-nowrap font-mono text-xs tabular-nums text-slate-500">
                          0.00 USDT
                        </span>
                      )}
                    </TableCell>

                    <TableCell>
                      <span className="whitespace-nowrap font-mono text-xs font-semibold text-ink">
                        {entry.totalOrders}{' '}
                        <span className="font-normal text-emerald-400">
                          ({entry.completedOrders} done)
                        </span>
                      </span>
                    </TableCell>

                    <TableCell>
                      {visibleUids.length === 0 ? (
                        <span className="text-xs text-muted">—</span>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {visibleUids.map((uid) => {
                            const key = `uid:${entry.userId}:${uid}`;
                            return (
                              <button
                                key={uid}
                                type="button"
                                title="Click to copy UID"
                                onClick={() => void handleCopy(key, uid)}
                                className="inline-flex items-center gap-1 rounded-md border border-border bg-[#0B1120] px-2 py-0.5 font-mono text-[11px] text-slate-200 transition-colors hover:border-cyan-500/50 hover:text-ink"
                              >
                                <span>{uid}</span>
                                {copiedKey === key && (
                                  <Check className="h-3 w-3 text-emerald-400" />
                                )}
                              </button>
                            );
                          })}
                          {extraUidCount > 0 && (
                            <span className="text-[11px] text-muted">+{extraUidCount} more</span>
                          )}
                        </div>
                      )}
                    </TableCell>

                    <TableCell className="whitespace-nowrap text-xs text-muted">
                      {formatShortDate(entry.lastOrderAt)}
                    </TableCell>

                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        {entry.username && (
                          <a
                            href={`https://t.me/${entry.username.replace(/^@/, '')}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/25"
                          >
                            Telegram
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setDetailUserId(entry.userId)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Details
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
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
