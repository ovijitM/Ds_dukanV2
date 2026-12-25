'use client';

import { Permission, REFERRAL_TIERS } from '@dsdukan/shared';
import { useQuery } from '@tanstack/react-query';
import { Award, GitBranch, Search, TrendingDown, Users, Wallet } from 'lucide-react';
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
import {
  formatUserDisplayName,
  userStatusBadgeVariant,
} from '@/components/users/user-detail-drawer';
import { apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';

interface AdminReferralsSummary {
  totalReferrers: number;
  totalReferredUsers: number;
  totalQualifiedReferrals: number;
  totalCommissionPaidUsdt: string;
  totalClawbacksUsdt: string;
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
  const searchParams = useSearchParams();
  const initialUserId = searchParams.get('userId');

  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState('');
  const [sortBy, setSortBy] = useState<'earned' | 'qualified' | 'total' | 'recent'>('earned');
  const [hasReferralsOnly, setHasReferralsOnly] = useState(true);
  const [page, setPage] = useState(1);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(initialUserId);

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
            Monitor active referrers, tiered profit commissions, referral trees, and clawbacks.
          </p>
        </div>
        <div className="rounded-xl border border-border bg-surface px-3 py-1.5 text-xs text-muted">
          Matched referrers: <span className="font-mono font-semibold text-ink">{total}</span>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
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
                setSortBy(e.target.value as 'earned' | 'qualified' | 'total' | 'recent');
                setPage(1);
              }}
            >
              <option value="earned">Sort: Highest Commission</option>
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
                <TableHead>Commission Earned</TableHead>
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
                    <p className="font-mono text-xs font-semibold tabular-nums text-emerald-400">
                      {row.totalEarned} USDT
                    </p>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setSelectedUserId(row.id)}
                    >
                      <GitBranch className="h-3.5 w-3.5" />
                      View Tree
                    </Button>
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
        onClose={() => setSelectedUserId(null)}
        onSelectUser={(nextId) => setSelectedUserId(nextId)}
      />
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
