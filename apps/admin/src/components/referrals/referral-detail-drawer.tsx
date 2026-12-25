'use client';

import { UserStatus, WalletTxType } from '@dsdukan/shared';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Check, Copy, GitBranch, Receipt, ShieldBan, ShieldCheck, Users, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { cn } from '@/lib/cn';

export interface AdminReferralUplineView {
  id: string;
  telegramId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  referralCode: string;
  status: UserStatus;
}

export interface AdminReferrerRowView {
  id: string;
  telegramId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  referralCode: string;
  status: UserStatus;
  referralCommissionRestricted?: boolean;
  referralCommissionRestrictedReason?: string | null;
  totalReferred: number;
  qualifiedReferred: number;
  totalEarned: string;
  pendingEarned: string;
  tier: {
    tier: number;
    name: string;
    emoji: string;
    ratePct: number;
  };
  upline: AdminReferralUplineView | null;
  createdAt: string;
  lastActiveAt: string;
}

export interface AdminReferredMemberView {
  id: string;
  telegramId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  referralCode: string;
  status: UserStatus;
  isQualified: boolean;
  qualifiedAt: string | null;
  completedOrders: number;
  commissionEarned: string;
  commissionPending: string;
  joinedAt: string;
}

export interface AdminReferralLedgerEntryView {
  id: string;
  txCode: string;
  type: WalletTxType;
  amount: string;
  balanceAfter: string;
  referenceId: string;
  note: string;
  createdAt: string;
}

export interface AdminReferralTreeResult {
  referrer: AdminReferrerRowView;
  referredUsers: {
    items: AdminReferredMemberView[];
    total: number;
    page: number;
    limit: number;
  };
  recentLedger: AdminReferralLedgerEntryView[];
}

interface ReferralDetailDrawerProps {
  userId: string | null;
  canRestrict?: boolean;
  onClose: () => void;
  onSelectUser: (nextUserId: string) => void;
  onToggleCommissionRestriction?: (referrer: AdminReferrerRowView) => void;
}

export function ReferralDetailDrawer({
  userId,
  canRestrict = false,
  onClose,
  onSelectUser,
  onToggleCommissionRestriction,
}: ReferralDetailDrawerProps) {
  const [page, setPage] = useState(1);
  const [activeTab, setActiveTab] = useState<'members' | 'ledger'>('members');
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    setPage(1);
    setActiveTab('members');
    setCopiedCode(false);
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [userId, onClose]);

  const treeQuery = useQuery({
    queryKey: ['referral-tree', userId, page],
    enabled: Boolean(userId),
    queryFn: () =>
      apiFetch<AdminReferralTreeResult>(`/referrals/${userId}/tree?page=${page}&limit=15`),
  });

  if (!userId) return null;

  const data = treeQuery.data;
  const referrer = data?.referrer;
  const members = data?.referredUsers.items ?? [];
  const membersTotal = data?.referredUsers.total ?? 0;
  const membersPages = Math.max(1, Math.ceil(membersTotal / 15));
  const ledger = data?.recentLedger ?? [];

  const handleCopyCode = async () => {
    if (!referrer?.referralCode || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(referrer.referralCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Referral tree and commissions"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-4xl flex-col border-l border-border bg-surface shadow-2xl"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <GitBranch className="h-4 w-4 text-cyan-400" />
              <h3 className="truncate text-base font-semibold text-ink">
                {referrer ? formatUserDisplayName(referrer) : 'Loading referral tree...'}
              </h3>
              {referrer && (
                <>
                  <Badge variant={userStatusBadgeVariant(referrer.status)}>{referrer.status}</Badge>
                  <Badge variant="warning">
                    {referrer.tier.emoji} Tier {referrer.tier.tier} · {referrer.tier.name} (
                    {referrer.tier.ratePct}%)
                  </Badge>
                  {referrer.referralCommissionRestricted && (
                    <Badge variant="danger">Commission Restricted</Badge>
                  )}
                </>
              )}
            </div>
            {referrer && (
              <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs text-muted">
                <span>TG {referrer.telegramId}</span>
                {referrer.username && <span>· @{referrer.username}</span>}
                <span>· Code: {referrer.referralCode}</span>
                <button
                  type="button"
                  onClick={() => void handleCopyCode()}
                  className="inline-flex items-center gap-1 rounded border border-border bg-[#0B1120] px-1.5 py-0.5 text-[11px] text-slate-300 hover:text-ink"
                >
                  {copiedCode ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            {referrer && canRestrict && onToggleCommissionRestriction && (
              <Button
                size="sm"
                variant={referrer.referralCommissionRestricted ? 'outline' : 'danger'}
                onClick={() => onToggleCommissionRestriction(referrer)}
              >
                {referrer.referralCommissionRestricted ? (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                    Allow Commission
                  </>
                ) : (
                  <>
                    <ShieldBan className="h-3.5 w-3.5" />
                    Restrict Commission
                  </>
                )}
              </Button>
            )}
            <button
              type="button"
              aria-label="Close referral drawer"
              onClick={onClose}
              className="rounded-lg p-1 text-muted transition-colors hover:bg-slate-800 hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {treeQuery.isLoading ? (
            <div className="rounded-xl border border-border bg-[#0B1120] p-4 text-xs text-muted">
              Loading referral tree...
            </div>
          ) : treeQuery.isError || !referrer ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 p-4 text-xs text-rose-300">
              Unable to load referral details for this user.
            </div>
          ) : (
            <>
              {referrer.referralCommissionRestricted && (
                <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-950/40 px-4 py-3 text-xs text-rose-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  <div>
                    <p className="font-semibold">Referral Commission Restricted</p>
                    <p className="mt-0.5 text-rose-300/90">
                      {referrer.referralCommissionRestrictedReason ||
                        'This user is blocked from earning referral commissions.'}
                    </p>
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-muted">Total Invited</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-ink">
                    {referrer.totalReferred}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-muted">
                    Qualified (Active)
                  </p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-emerald-400">
                    {referrer.qualifiedReferred}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-muted">Commission Rate</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-amber-300">
                    {referrer.tier.ratePct}%
                  </p>
                </div>
                <div className="rounded-xl border border-amber-500/25 bg-[#0B1120] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-muted">
                    Pending (Weekly)
                  </p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-amber-300">
                    {referrer.pendingEarned} USDT
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-muted">
                    Paid Commission
                  </p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-cyan-400">
                    {referrer.totalEarned} USDT
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-[#0B1120] px-4 py-3 text-xs">
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-muted">Referred By</p>
                  {referrer.upline ? (
                    <p className="mt-0.5 font-medium text-ink">
                      {formatUserDisplayName(referrer.upline)}{' '}
                      <span className="font-mono text-muted">
                        (TG {referrer.upline.telegramId} · {referrer.upline.referralCode})
                      </span>
                    </p>
                  ) : (
                    <p className="mt-0.5 text-muted">Direct signup (no upline referrer)</p>
                  )}
                </div>
                {referrer.upline && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onSelectUser(referrer.upline!.id)}
                  >
                    Inspect Upline
                  </Button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
                <button
                  type="button"
                  onClick={() => setActiveTab('members')}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                    activeTab === 'members'
                      ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                      : 'border-border bg-[#0B1120] text-muted hover:text-ink',
                  )}
                >
                  <Users className="h-3.5 w-3.5" />
                  Referred Users ({membersTotal})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('ledger')}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                    activeTab === 'ledger'
                      ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                      : 'border-border bg-[#0B1120] text-muted hover:text-ink',
                  )}
                >
                  <Receipt className="h-3.5 w-3.5" />
                  Commission Ledger ({ledger.length})
                </button>
              </div>

              {activeTab === 'members' ? (
                <div className="space-y-3">
                  {members.length === 0 ? (
                    <div className="rounded-xl border border-border bg-[#0B1120] p-5 text-xs text-muted">
                      This user has not referred anyone yet.
                    </div>
                  ) : (
                    <div className="overflow-hidden rounded-xl border border-border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Referred User</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Orders</TableHead>
                            <TableHead>Pending (Weekly)</TableHead>
                            <TableHead>Paid Commission</TableHead>
                            <TableHead>Joined</TableHead>
                            <TableHead className="text-right">Tree</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {members.map((member) => (
                            <TableRow key={member.id}>
                              <TableCell>
                                <p className="text-xs font-medium text-ink">
                                  {formatUserDisplayName(member)}
                                </p>
                                <p className="font-mono text-[11px] text-muted">
                                  TG {member.telegramId}
                                  {member.username ? ` · @${member.username}` : ''}
                                </p>
                              </TableCell>
                              <TableCell>
                                <Badge variant={member.isQualified ? 'success' : 'warning'}>
                                  {member.isQualified ? 'Qualified' : 'Pending'}
                                </Badge>
                              </TableCell>
                              <TableCell className="font-mono text-xs tabular-nums text-ink">
                                {member.completedOrders}
                              </TableCell>
                              <TableCell>
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={
                                      Number(member.commissionPending) > 0
                                        ? 'font-mono text-xs font-semibold tabular-nums text-amber-300'
                                        : 'font-mono text-xs tabular-nums text-muted'
                                    }
                                  >
                                    {member.commissionPending} USDT
                                  </span>
                                  {Number(member.commissionPending) > 0 && (
                                    <Badge variant="warning">Pending</Badge>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell className="font-mono text-xs font-semibold tabular-nums text-emerald-400">
                                {member.commissionEarned} USDT
                              </TableCell>
                              <TableCell className="text-xs text-muted">
                                {new Date(member.joinedAt).toLocaleDateString()}
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => onSelectUser(member.id)}
                                >
                                  Inspect
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}

                  {membersPages > 1 && (
                    <div className="flex items-center justify-between text-xs text-muted">
                      <span>
                        Page {page} of {membersPages}
                      </span>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={page <= 1}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                        >
                          Previous
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={page >= membersPages}
                          onClick={() => setPage((p) => Math.min(membersPages, p + 1))}
                        >
                          Next
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              ) : ledger.length === 0 ? (
                <div className="rounded-xl border border-border bg-[#0B1120] p-5 text-xs text-muted">
                  No referral commission or clawback entries recorded yet.
                </div>
              ) : (
                <div className="overflow-hidden rounded-xl border border-border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Entry</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Amount</TableHead>
                        <TableHead>Balance After</TableHead>
                        <TableHead>Details</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {ledger.map((tx) => {
                        const isClawback = tx.type === WalletTxType.REFERRAL_CLAWBACK;
                        return (
                          <TableRow key={tx.id}>
                            <TableCell>
                              <p className="font-mono text-xs text-ink">{tx.txCode}</p>
                              <p className="text-[11px] text-muted">
                                {new Date(tx.createdAt).toLocaleString()}
                              </p>
                            </TableCell>
                            <TableCell>
                              <Badge variant={isClawback ? 'danger' : 'success'}>
                                {isClawback ? 'Clawback' : 'Commission'}
                              </Badge>
                            </TableCell>
                            <TableCell
                              className={cn(
                                'font-mono text-xs font-semibold tabular-nums',
                                isClawback ? 'text-rose-400' : 'text-emerald-400',
                              )}
                            >
                              {tx.amount} USDT
                            </TableCell>
                            <TableCell className="font-mono text-xs tabular-nums text-muted">
                              {tx.balanceAfter} USDT
                            </TableCell>
                            <TableCell className="max-w-xs text-xs text-slate-300">
                              {tx.note}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
