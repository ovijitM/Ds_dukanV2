'use client';

import { Permission, REFERRAL_TIERS } from '@dsdukan/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, CheckCircle2, Clock, GitBranch, Search, Send, ShieldBan, ShieldCheck, TrendingDown, Users, Wallet } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import {
  AdminReferrerRowView,
  ReferralDetailDrawer,
} from '@/components/referrals/referral-detail-drawer';
import { AccessDenied } from '@/components/ui/access-denied';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  formatUserDisplayName,
  userStatusBadgeVariant,
} from '@/components/users/user-detail-drawer';
import { ApiError, apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';

interface AdminReferralsSummary {
  totalReferrers: number;
  totalReferredUsers: number;
  totalQualifiedReferrals: number;
  totalCommissionPaidUsdt: string;
  totalCommissionPendingUsdt: string;
  pendingOrderCount: number;
  totalClawbacksUsdt: string;
  payoutSchedule: string;
}

interface WeeklyDistributionResponse {
  batchCode: string;
  distributedAt: string;
  paidReferrers: number;
  paidOrders: number;
  totalDistributedUsdt: string;
  skippedRestrictedReferrers: number;
}

interface AdminReferralsPageResponse {
  summary: AdminReferralsSummary;
  items: AdminReferrerRowView[];
  total: number;
  page: number;
  limit: number;
}

function ReferralsPageContent() {
  const { can } = usePermissions();
  const allowed = can(Permission.USERS_VIEW);
  const canRestrict = can(Permission.USERS_RESTRICT);
  const canDistribute = can(Permission.WALLET_ADJUST_BALANCE);
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const initialUserId = searchParams.get('userId');

  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState('');
  const [sortBy, setSortBy] = useState<'earned' | 'pending' | 'qualified' | 'total' | 'recent'>(
    'pending',
  );
  const [hasReferralsOnly, setHasReferralsOnly] = useState(true);
  const [page, setPage] = useState(1);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(initialUserId);
  const [restrictTarget, setRestrictTarget] = useState<AdminReferrerRowView | null>(null);
  const [restrictReason, setRestrictReason] = useState('');
  const [restrictError, setRestrictError] = useState<string | null>(null);
  const [distributeConfirmOpen, setDistributeConfirmOpen] = useState(false);
  const [distributeError, setDistributeError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const distributeMutation = useMutation({
    mutationFn: () =>
      apiFetch<WeeklyDistributionResponse>('/referrals/distribute-weekly', {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setDistributeConfirmOpen(false);
      setDistributeError(null);
      if (res.paidReferrers === 0) {
        setNotice(
          res.skippedRestrictedReferrers > 0
            ? `No eligible pending payouts distributed (${res.skippedRestrictedReferrers} restricted referrer(s) held).`
            : 'No pending referral commissions available to distribute right now.',
        );
      } else {
        setNotice(
          `Distributed ${res.totalDistributedUsdt} USDT across ${res.paidReferrers} referrer(s) (${res.paidOrders} order(s)) · Batch ${res.batchCode}.`,
        );
      }
      void queryClient.invalidateQueries({ queryKey: ['referrals-admin'] });
      void queryClient.invalidateQueries({ queryKey: ['referral-tree'] });
    },
    onError: (err) => {
      setDistributeError(
        err instanceof ApiError ? err.message : 'Unable to distribute weekly referral payouts',
      );
    },
  });

  const restrictionMutation = useMutation({
    mutationFn: ({
      userId,
      restricted,
      reason,
    }: {
      userId: string;
      restricted: boolean;
      reason?: string | null;
    }) =>
      apiFetch<AdminReferrerRowView>(`/referrals/${userId}/commission-restriction`, {
        method: 'PATCH',
        body: JSON.stringify({ restricted, reason: reason ?? null }),
      }),
    onSuccess: (updated) => {
      setRestrictTarget(null);
      setRestrictReason('');
      setRestrictError(null);
      setNotice(
        updated.referralCommissionRestricted
          ? `Restricted referral commissions for ${formatUserDisplayName(updated)}.`
          : `Restored referral commissions for ${formatUserDisplayName(updated)}.`,
      );
      void queryClient.invalidateQueries({ queryKey: ['referrals-admin'] });
      void queryClient.invalidateQueries({ queryKey: ['referral-tree', updated.id] });
    },
    onError: (err) => {
      setRestrictError(
        err instanceof ApiError ? err.message : 'Unable to update referral commission restriction',
      );
    },
  });

  const handleToggleRestriction = (row: AdminReferrerRowView) => {
    setRestrictError(null);
    if (row.referralCommissionRestricted) {
      restrictionMutation.mutate({ userId: row.id, restricted: false, reason: null });
    } else {
      setRestrictTarget(row);
      setRestrictReason('Suspected bulk fake referrals');
    }
  };

  useEffect(() => {
    if (initialUserId) {
      setSelectedUserId(initialUserId);
    }
  }, [initialUserId]);

  const params = new URLSearchParams({
    page: String(page),
    limit: '20',
    sortBy,
    hasReferralsOnly: hasReferralsOnly ? 'true' : 'false',
  });
  if (search.trim()) params.set('search', search.trim());
  if (tierFilter) params.set('tier', tierFilter);

  const referralsQuery = useQuery({
    queryKey: ['referrals-admin', search, tierFilter, sortBy, hasReferralsOnly, page],
    enabled: allowed,
    queryFn: () => apiFetch<AdminReferralsPageResponse>(`/referrals?${params.toString()}`),
  });

  if (!allowed) {
    return <AccessDenied requiredPermission={Permission.USERS_VIEW} />;
  }

  const summary = referralsQuery.data?.summary;
  const items = referralsQuery.data?.items ?? [];
  const total = referralsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 20));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Referral Management</h1>
          <p className="mt-1 text-sm text-muted">
            Monitor active referrers, pending weekly commissions, referral trees, and clawbacks.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">
            <Clock className="h-3.5 w-3.5 text-amber-400" />
            <span>{summary?.payoutSchedule ?? 'Weekly · Mondays 00:00 UTC'}</span>
          </div>
          {canDistribute && (
            <Button
              size="sm"
              disabled={
                distributeMutation.isPending ||
                Number(summary?.totalCommissionPendingUsdt ?? '0') <= 0
              }
              onClick={() => {
                setDistributeError(null);
                setDistributeConfirmOpen(true);
              }}
            >
              <Send className="h-3.5 w-3.5" />
              Distribute Pending Now
            </Button>
          )}
          <div className="rounded-xl border border-border bg-surface px-3 py-1.5 text-xs text-muted">
            Matched referrers: <span className="font-mono font-semibold text-ink">{total}</span>
          </div>
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{notice}</span>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Active Referrers</span>
            <GitBranch className="h-4 w-4 text-cyan-400" />
          </div>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums text-ink">
            {summary?.totalReferrers ?? 0}
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Total Referred Users</span>
            <Users className="h-4 w-4 text-indigo-400" />
          </div>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums text-ink">
            {summary?.totalReferredUsers ?? 0}
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Qualified Referrals</span>
            <Award className="h-4 w-4 text-amber-400" />
          </div>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums text-emerald-400">
            {summary?.totalQualifiedReferrals ?? 0}
          </p>
        </Card>

        <Card className="border-amber-500/25 p-4">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Pending Weekly Payout</span>
            <Clock className="h-4 w-4 text-amber-400" />
          </div>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums text-amber-300">
            {summary?.totalCommissionPendingUsdt ?? '0.0000'} USDT
          </p>
          <p className="mt-1 text-[11px] text-muted">
            {summary?.pendingOrderCount ?? 0} pending order(s)
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Commissions Paid</span>
            <Wallet className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums text-emerald-400">
            {summary?.totalCommissionPaidUsdt ?? '0.0000'} USDT
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Refund Clawbacks</span>
            <TrendingDown className="h-4 w-4 text-rose-400" />
          </div>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums text-rose-400">
            {summary?.totalClawbacksUsdt ?? '0.0000'} USDT
          </p>
        </Card>
      </div>

      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            Commission Tiers:
          </span>
          {REFERRAL_TIERS.map((tier) => (
            <span
              key={tier.tier}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-[#0B1120] px-2.5 py-1 text-xs text-slate-200"
            >
              <span>{tier.emoji}</span>
              <span className="font-medium">{tier.name}</span>
              <span className="text-muted">({tier.rangeLabel})</span>
              <span className="font-mono font-semibold text-emerald-400">{tier.ratePct}%</span>
            </span>
          ))}
        </div>
      </Card>

      <Card className="p-4">
        <div className="grid gap-3 md:grid-cols-12 md:items-center">
          <div className="relative md:col-span-4">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
            <Input
              aria-label="Search referrers"
              placeholder="Search Telegram ID, @username, name, code..."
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
              aria-label="Filter by tier"
              value={tierFilter}
              onChange={(e) => {
                setTierFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All Tiers</option>
              {REFERRAL_TIERS.map((t) => (
                <option key={t.tier} value={String(t.tier)}>
                  Tier {t.tier} · {t.name} ({t.ratePct}%)
                </option>
              ))}
            </Select>
          </div>

          <div className="md:col-span-3">
            <Select
              aria-label="Sort referrers"
              value={sortBy}
              onChange={(e) => {
                setSortBy(
                  e.target.value as 'earned' | 'pending' | 'qualified' | 'total' | 'recent',
                );
                setPage(1);
              }}
            >
              <option value="pending">Sort: Highest Pending</option>
              <option value="earned">Sort: Highest Paid</option>
              <option value="qualified">Sort: Most Qualified</option>
              <option value="total">Sort: Most Invited</option>
              <option value="recent">Sort: Most Recent</option>
            </Select>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-[#0B1120] px-3 py-2 md:col-span-3">
            <span className="text-xs text-slate-300">Active referrers only</span>
            <Switch
              aria-label="Active referrers only"
              checked={hasReferralsOnly}
              onCheckedChange={(checked) => {
                setHasReferralsOnly(checked);
                setPage(1);
              }}
            />
          </div>
        </div>
      </Card>

      <Card>
        {referralsQuery.isLoading ? (
          <div className="p-6 text-sm text-muted">Loading referral analytics...</div>
        ) : referralsQuery.isError ? (
          <div className="p-6 text-sm text-rose-400">Failed to load referral data.</div>
        ) : items.length === 0 ? (
          <div className="p-6 text-sm text-muted">
            No matching referrers found. Turn off &ldquo;Active referrers only&rdquo; to inspect all
            customers.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Referrer</TableHead>
                <TableHead>Code &amp; Upline</TableHead>
                <TableHead>Tier</TableHead>
                <TableHead>Invited / Qualified</TableHead>
                <TableHead>Pending (Weekly)</TableHead>
                <TableHead>Paid Commission</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-xs font-medium text-ink">{formatUserDisplayName(row)}</p>
                        <Badge variant={userStatusBadgeVariant(row.status)}>{row.status}</Badge>
                        {row.referralCommissionRestricted && (
                          <Badge variant="danger">Commission Restricted</Badge>
                        )}
                      </div>
                      <p className="font-mono text-[11px] text-muted">
                        TG {row.telegramId}
                        {row.username ? ` · @${row.username}` : ''}
                      </p>
                    </div>
                  </TableCell>
                  <TableCell>
                    <p className="font-mono text-xs font-semibold text-cyan-300">
                      {row.referralCode}
                    </p>
                    <p className="text-[11px] text-muted">
                      {row.upline
                        ? `By ${formatUserDisplayName(row.upline)}`
                        : 'Direct signup'}
                    </p>
                  </TableCell>
                  <TableCell>
                    <Badge variant="warning">
                      {row.tier.emoji} Tier {row.tier.tier} · {row.tier.ratePct}%
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <p className="font-mono text-xs tabular-nums text-ink">
                      <span className="font-semibold text-emerald-400">
                        {row.qualifiedReferred}
                      </span>{' '}
                      qualified / {row.totalReferred} total
                    </p>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={
                          Number(row.pendingEarned) > 0
                            ? 'font-mono text-xs font-semibold tabular-nums text-amber-300'
                            : 'font-mono text-xs tabular-nums text-muted'
                        }
                      >
                        {row.pendingEarned} USDT
                      </span>
                      {Number(row.pendingEarned) > 0 && <Badge variant="warning">Pending</Badge>}
                    </div>
                  </TableCell>
                  <TableCell>
                    <p className="font-mono text-xs font-semibold tabular-nums text-emerald-400">
                      {row.totalEarned} USDT
                    </p>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {canRestrict && (
                        <Button
                          size="sm"
                          variant={row.referralCommissionRestricted ? 'outline' : 'danger'}
                          disabled={restrictionMutation.isPending}
                          onClick={() => handleToggleRestriction(row)}
                        >
                          {row.referralCommissionRestricted ? (
                            <>
                              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                              Allow
                            </>
                          ) : (
                            <>
                              <ShieldBan className="h-3.5 w-3.5" />
                              Restrict
                            </>
                          )}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setSelectedUserId(row.id)}
                      >
                        <GitBranch className="h-3.5 w-3.5" />
                        View Tree
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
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

      <ReferralDetailDrawer
        userId={selectedUserId}
        canRestrict={canRestrict}
        onClose={() => setSelectedUserId(null)}
        onSelectUser={(nextId) => setSelectedUserId(nextId)}
        onToggleCommissionRestriction={handleToggleRestriction}
      />

      <Dialog
        open={Boolean(restrictTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setRestrictTarget(null);
            setRestrictError(null);
          }
        }}
        title="Restrict Referral Commission"
        description="Blocks this user from earning referral commissions or advancing referral tiers (their normal purchases continue unaffected)."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!restrictTarget) return;
            const trimmed = restrictReason.trim();
            if (!trimmed) {
              setRestrictError('Please provide a reason for restricting referral commissions.');
              return;
            }
            restrictionMutation.mutate({
              userId: restrictTarget.id,
              restricted: true,
              reason: trimmed,
            });
          }}
          className="space-y-4"
        >
          {restrictTarget && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              Target: <strong>{formatUserDisplayName(restrictTarget)}</strong> (TG{' '}
              <span className="font-mono">{restrictTarget.telegramId}</span> · Code{' '}
              <span className="font-mono">{restrictTarget.referralCode}</span>)
            </div>
          )}

          {restrictError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
              {restrictError}
            </div>
          )}

          <div>
            <label htmlFor="restrict-ref-reason" className="mb-1 block text-xs font-medium text-ink">
              Reason
            </label>
            <Textarea
              id="restrict-ref-reason"
              rows={3}
              placeholder="e.g. Bulk fake referral signups / self-referral abuse"
              value={restrictReason}
              onChange={(e) => setRestrictReason(e.target.value)}
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={restrictionMutation.isPending}
              onClick={() => setRestrictTarget(null)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={restrictionMutation.isPending}>
              <ShieldBan className="h-3.5 w-3.5" />
              {restrictionMutation.isPending ? 'Saving...' : 'Restrict Commission'}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={distributeConfirmOpen}
        onOpenChange={(open) => {
          if (!open) {
            setDistributeConfirmOpen(false);
            setDistributeError(null);
          }
        }}
        title="Distribute Pending Referral Rewards"
        description="Credits all eligible PENDING referral commissions to referrers' USDT wallets immediately and sends Telegram payout notifications. Restricted or blocked referrers are automatically skipped."
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            <p className="font-semibold">
              Pending Total: <span className="font-mono">{summary?.totalCommissionPendingUsdt ?? '0.0000'} USDT</span>
            </p>
            <p className="mt-1 text-amber-200/80">
              {summary?.pendingOrderCount ?? 0} pending order(s) waiting for weekly distribution.
            </p>
          </div>

          {distributeError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
              {distributeError}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={distributeMutation.isPending}
              onClick={() => setDistributeConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={distributeMutation.isPending}
              onClick={() => distributeMutation.mutate()}
            >
              <Send className="h-3.5 w-3.5" />
              {distributeMutation.isPending ? 'Distributing...' : 'Confirm & Distribute Now'}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

export default function ReferralsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-muted">Loading referral management...</div>}>
      <ReferralsPageContent />
    </Suspense>
  );
}
