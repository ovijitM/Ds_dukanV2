'use client';

import {
  compareUsdt,
  getReferralTier,
  UserStatus,
  WalletReferenceType,
  WalletTxType,
} from '@dsdukan/shared';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Check, Copy, ShieldBan, Wallet, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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

export interface UserReferralStatsView {
  totalReferred: number;
  qualifiedReferred?: number;
  totalEarned: string;
}

export interface UserView {
  id: string;
  telegramId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  walletBalance: string;
  referralCode: string;
  referredBy: string | null;
  referralStats: UserReferralStatsView;
  status: UserStatus;
  restrictionReason: string | null;
  lastActiveAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserRefSummary {
  id: string;
  telegramId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  referralCode: string;
  status: UserStatus;
  createdAt: string;
}

export interface UserOrderStatsView {
  completedOrders: number;
  totalOrders: number;
  netRevenueUsdt: string;
  netProfitUsdt: string;
}

export interface UserDetailView extends UserView {
  referrer: UserRefSummary | null;
  referredUsers: UserRefSummary[];
  orderStats?: UserOrderStatsView;
}

export interface WalletTxView {
  id: string;
  txCode: string;
  userId: string;
  type: WalletTxType;
  amount: string;
  balanceBefore: string;
  balanceAfter: string;
  referenceType: WalletReferenceType;
  referenceId: string;
  idempotencyKey: string;
  performedByStaffId: string | null;
  note: string;
  createdAt: string;
}

export interface WalletTxPageResult {
  items: WalletTxView[];
  total: number;
  page: number;
  limit: number;
}

export function formatUserDisplayName(user: {
  firstName: string | null;
  lastName: string | null;
  username: string | null;
  telegramId: string;
}): string {
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  if (fullName) return fullName;
  if (user.username) return `@${user.username}`;
  return `TG ${user.telegramId}`;
}

export function userStatusBadgeVariant(
  status: UserStatus,
): 'success' | 'warning' | 'danger' {
  if (status === UserStatus.ACTIVE) return 'success';
  if (status === UserStatus.RESTRICTED) return 'warning';
  return 'danger';
}

function txTypeBadgeVariant(
  type: WalletTxType,
): 'success' | 'warning' | 'danger' | 'info' | 'default' {
  switch (type) {
    case WalletTxType.DEPOSIT:
    case WalletTxType.REFUND_CREDIT:
    case WalletTxType.REFERRAL_COMMISSION:
    case WalletTxType.ADMIN_CREDIT:
      return 'success';
    case WalletTxType.ADMIN_DEBIT:
    case WalletTxType.REFERRAL_CLAWBACK:
      return 'danger';
    case WalletTxType.PURCHASE_DEBIT:
      return 'info';
    default:
      return 'default';
  }
}

function txTypeLabel(type: WalletTxType): string {
  switch (type) {
    case WalletTxType.PURCHASE_DEBIT:
      return 'Purchase';
    case WalletTxType.REFUND_CREDIT:
      return 'Refund';
    case WalletTxType.DEPOSIT:
      return 'Deposit';
    case WalletTxType.REFERRAL_COMMISSION:
      return 'Referral';
    case WalletTxType.REFERRAL_CLAWBACK:
      return 'Clawback';
    case WalletTxType.ADMIN_CREDIT:
      return 'Admin Credit';
    case WalletTxType.ADMIN_DEBIT:
      return 'Admin Debit';
    default:
      return type;
  }
}

function formatCompactUsdt(raw: string): string {
  const num = Number(raw);
  if (!Number.isFinite(num)) return raw;
  const fixed4 = num.toFixed(4);
  return fixed4.endsWith('00') ? num.toFixed(2) : fixed4.replace(/0+$/, '');
}

function formatCompactTxTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatShortTxCode(txCode: string): string {
  const parts = txCode.split('-');
  return parts.length >= 3 ? `#${parts[parts.length - 1]}` : txCode;
}

function extractLedgerOrderCode(note: string): string | null {
  const match = note.match(/\b((?:ORD|DEP)-[A-Z0-9]+(?:-[A-Z0-9]+)?)\b/i);
  return match?.[1] ?? null;
}

interface UserDetailDrawerProps {
  userId: string | null;
  escapeDisabled?: boolean;
  onClose: () => void;
  canAdjustBalance: boolean;
  canRestrict: boolean;
  onOpenAdjust: (user: UserView) => void;
  onOpenStatus: (user: UserView) => void;
}

export function UserDetailDrawer({
  userId,
  escapeDisabled = false,
  onClose,
  canAdjustBalance,
  canRestrict,
  onOpenAdjust,
  onOpenStatus,
}: UserDetailDrawerProps) {
  const [txTypeFilter, setTxTypeFilter] = useState<string>('');
  const [txPage, setTxPage] = useState(1);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopyCode = async (key: string, value: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      }
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1500);
    } catch {
      // ignore clipboard denial
    }
  };

  useEffect(() => {
    setTxTypeFilter('');
    setTxPage(1);
  }, [userId]);

  useEffect(() => {
    if (!userId || escapeDisabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [userId, escapeDisabled, onClose]);

  const detailQuery = useQuery({
    queryKey: ['user-detail', userId],
    enabled: Boolean(userId),
    queryFn: () => apiFetch<UserDetailView>(`/users/${userId}`),
  });

  const txParams = new URLSearchParams({
    page: String(txPage),
    limit: '10',
  });
  if (txTypeFilter) {
    txParams.set('type', txTypeFilter);
  }

  const txQuery = useQuery({
    queryKey: ['wallet-transactions', userId, txTypeFilter, txPage],
    enabled: Boolean(userId),
    queryFn: () =>
      apiFetch<WalletTxPageResult>(`/wallet/users/${userId}/transactions?${txParams.toString()}`),
  });

  if (!userId) return null;

  const user = detailQuery.data;
  const isNegative = user ? compareUsdt(user.walletBalance, '0') < 0 : false;
  const txTotal = txQuery.data?.total ?? 0;
  const txTotalPages = Math.max(1, Math.ceil(txTotal / 10));

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Customer profile and wallet ledger"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-4xl flex-col border-l border-border bg-surface shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-base font-semibold text-ink">
                {user ? formatUserDisplayName(user) : 'Loading customer...'}
              </h3>
              {user && (
                <Badge variant={userStatusBadgeVariant(user.status)}>{user.status}</Badge>
              )}
              {isNegative && <Badge variant="danger">Negative Balance</Badge>}
            </div>
            {user && (
              <p className="mt-0.5 font-mono text-xs text-muted">
                TG ID: {user.telegramId}
                {user.username ? ` · @${user.username}` : ''} · Ref: {user.referralCode}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {user && canAdjustBalance && (
              <Button size="sm" onClick={() => onOpenAdjust(user)}>
                <Wallet className="h-3.5 w-3.5" />
                Adjust Balance
              </Button>
            )}
            {user && canRestrict && (
              <Button size="sm" variant="outline" onClick={() => onOpenStatus(user)}>
                <ShieldBan className="h-3.5 w-3.5" />
                Change Status
              </Button>
            )}
            <button
              type="button"
              aria-label="Close drawer"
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
              Loading customer details...
            </div>
          ) : detailQuery.isError || !user ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 p-4 text-xs text-rose-300">
              Unable to load customer profile.
            </div>
          ) : (
            <>
              {user.restrictionReason && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <div>
                    <p className="font-semibold">Restriction / Block Reason</p>
                    <p className="mt-0.5 text-amber-300/90">{user.restrictionReason}</p>
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-muted">Wallet Balance</p>
                  <p
                    className={cn(
                      'mt-1 font-mono text-lg font-semibold tabular-nums',
                      isNegative ? 'text-rose-400' : 'text-emerald-400',
                    )}
                  >
                    {user.walletBalance} USDT
                  </p>
                </div>

                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-muted">Net Profit</p>
                  {(() => {
                    const stats = user.orderStats;
                    const profitStr = stats?.netProfitUsdt ?? '0.0000';
                    const profitCmp = compareUsdt(profitStr, '0');
                    const completed = stats?.completedOrders ?? 0;
                    const spentStr = stats?.netRevenueUsdt ?? '0.0000';
                    return (
                      <>
                        <p
                          className={cn(
                            'mt-1 font-mono text-lg font-semibold tabular-nums',
                            profitCmp > 0
                              ? 'text-emerald-400'
                              : profitCmp < 0
                                ? 'text-rose-400'
                                : 'text-ink',
                          )}
                        >
                          {profitStr} USDT
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted">
                          Spent {spentStr} USDT
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {completed} completed {completed === 1 ? 'order' : 'orders'}
                        </p>
                      </>
                    );
                  })()}
                </div>

                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-muted">Referrals</p>
                  {(() => {
                    const qualified = user.referralStats.qualifiedReferred ?? 0;
                    const tier = getReferralTier(qualified);
                    return (
                      <>
                        <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-ink">
                          {qualified}{' '}
                          <span className="text-xs font-normal text-muted">
                            / {user.referralStats.totalReferred} joined
                          </span>
                        </p>
                        <p className="text-[11px] text-amber-300">
                          {tier.emoji} Tier {tier.tier} · {tier.name} ({tier.ratePct}%)
                        </p>
                        <p className="font-mono text-[11px] tabular-nums text-cyan-400">
                          Earned {user.referralStats.totalEarned} USDT
                        </p>
                      </>
                    );
                  })()}
                </div>

                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-muted">Last Active</p>
                  <p className="mt-1 text-xs font-medium text-ink">
                    {new Date(user.lastActiveAt).toLocaleString()}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    Joined {new Date(user.createdAt).toLocaleDateString()}
                  </p>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-xs font-semibold text-ink">Referred By</p>
                  {user.referrer ? (
                    <div className="mt-2 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-medium text-ink">
                          {formatUserDisplayName(user.referrer)}
                        </p>
                        <p className="font-mono text-[11px] text-muted">
                          TG {user.referrer.telegramId} · {user.referrer.referralCode}
                        </p>
                      </div>
                      <Badge variant={userStatusBadgeVariant(user.referrer.status)}>
                        {user.referrer.status}
                      </Badge>
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-muted">Direct signup (no referrer)</p>
                  )}
                </div>

                <div className="rounded-xl border border-border bg-[#0B1120] p-3.5">
                  <p className="text-xs font-semibold text-ink">
                    Referred Users ({user.referredUsers.length})
                  </p>
                  {user.referredUsers.length === 0 ? (
                    <p className="mt-2 text-xs text-muted">No referred users yet.</p>
                  ) : (
                    <ul className="mt-2 max-h-28 space-y-1.5 overflow-y-auto text-xs">
                      {user.referredUsers.map((ref) => (
                        <li
                          key={ref.id}
                          className="flex items-center justify-between rounded-lg border border-border/60 bg-surfaceElevated/60 px-2.5 py-1.5"
                        >
                          <span className="truncate text-ink">{formatUserDisplayName(ref)}</span>
                          <span className="font-mono text-[11px] text-muted">
                            {ref.telegramId}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </>
          )}

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold text-ink">Wallet Ledger</h4>
                <p className="text-xs text-muted">
                  Immutable balance movements ({txTotal} total entries)
                </p>
              </div>
              <div className="w-52">
                <Select
                  aria-label="Filter transactions by type"
                  value={txTypeFilter}
                  onChange={(e) => {
                    setTxTypeFilter(e.target.value);
                    setTxPage(1);
                  }}
                >
                  <option value="">All transaction types</option>
                  {Object.values(WalletTxType).map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-border bg-[#0B1120]">
              {txQuery.isLoading ? (
                <div className="p-4 text-xs text-muted">Loading wallet transactions...</div>
              ) : (txQuery.data?.items.length ?? 0) === 0 ? (
                <div className="p-4 text-xs text-muted">No wallet transactions found.</div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Entry</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Amount</TableHead>
                      <TableHead>Before → After</TableHead>
                      <TableHead>Order ID</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {txQuery.data?.items.map((tx) => {
                      const orderCode = extractLedgerOrderCode(tx.note);
                      const copyId = `ord:${tx.id}`;
                      const isCopied = copiedKey === copyId;
                      const isDebit = tx.amount.startsWith('-');
                      const signedAmount = isDebit
                        ? `${formatCompactUsdt(tx.amount)} USDT`
                        : `+${formatCompactUsdt(tx.amount)} USDT`;
                      return (
                        <TableRow key={tx.id}>
                          <TableCell className="whitespace-nowrap">
                            <p className="text-xs font-medium text-ink">
                              {formatCompactTxTime(tx.createdAt)}
                            </p>
                            <p
                              title={tx.txCode}
                              className="font-mono text-[10px] text-muted"
                            >
                              {formatShortTxCode(tx.txCode)}
                            </p>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <Badge variant={txTypeBadgeVariant(tx.type)}>
                              {txTypeLabel(tx.type)}
                            </Badge>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <span
                              title={`${tx.amount} USDT`}
                              className={cn(
                                'font-mono text-xs font-semibold tabular-nums',
                                isDebit ? 'text-rose-400' : 'text-emerald-400',
                              )}
                            >
                              {signedAmount}
                            </span>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <span
                              title={`${tx.balanceBefore} → ${tx.balanceAfter} USDT`}
                              className="font-mono text-[11px] tabular-nums text-muted"
                            >
                              {formatCompactUsdt(tx.balanceBefore)} →{' '}
                              {formatCompactUsdt(tx.balanceAfter)}
                            </span>
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            {orderCode ? (
                              <div
                                title={tx.note}
                                className="inline-flex items-center gap-1.5"
                              >
                                <span className="select-all rounded border border-border bg-surfaceElevated px-2 py-0.5 font-mono text-[11px] font-medium text-cyan-300">
                                  {orderCode}
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Copy ${orderCode}`}
                                  onClick={() => void handleCopyCode(copyId, orderCode)}
                                  className="inline-flex h-6 items-center gap-1 rounded border border-border/80 bg-surface px-1.5 text-[10px] text-muted transition-colors hover:border-cyan-500/50 hover:text-ink"
                                >
                                  {isCopied ? (
                                    <>
                                      <Check className="h-3 w-3 text-emerald-400" />
                                      <span className="text-emerald-400">Copied</span>
                                    </>
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                </button>
                              </div>
                            ) : (
                              <span
                                title={tx.note}
                                className="block max-w-[200px] truncate text-xs text-muted"
                              >
                                {tx.note || '—'}
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </div>

            {txTotalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-muted">
                <span>
                  Page {txPage} of {txTotalPages}
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={txPage <= 1}
                    onClick={() => setTxPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={txPage >= txTotalPages}
                    onClick={() => setTxPage((p) => Math.min(txTotalPages, p + 1))}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
