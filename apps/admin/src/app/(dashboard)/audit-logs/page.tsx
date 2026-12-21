'use client';

import { Permission } from '@dsdukan/shared';
import { useQuery } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { useState } from 'react';
import { AuditDiffDrawer, AuditLogItem } from '@/components/audit/audit-diff-drawer';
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

interface AuditPageResponse {
  items: AuditLogItem[];
  total: number;
  page: number;
  limit: number;
}

export default function AuditLogsPage() {
  const { can } = usePermissions();
  const allowed = can(Permission.AUDIT_VIEW);

  const [moduleFilter, setModuleFilter] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<AuditLogItem | null>(null);

  const queryParams = new URLSearchParams({
    page: String(page),
    limit: '20',
  });
  if (moduleFilter) queryParams.set('module', moduleFilter);
  if (staffEmail.trim()) queryParams.set('staffEmail', staffEmail.trim());
  if (fromDate) queryParams.set('from', new Date(fromDate).toISOString());
  if (toDate) queryParams.set('to', new Date(`${toDate}T23:59:59.999Z`).toISOString());

  const auditQuery = useQuery({
    queryKey: ['audit-logs', moduleFilter, staffEmail, fromDate, toDate, page],
    enabled: allowed,
    queryFn: () => apiFetch<AuditPageResponse>(`/audit-logs?${queryParams.toString()}`),
  });

  if (!allowed) {
    return <AccessDenied requiredPermission={Permission.AUDIT_VIEW} />;
  }

  const total = auditQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 20));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-ink">Audit logs</h1>
        <p className="mt-1 text-sm text-muted">
          Immutable administrative ledger recording before and after state snapshots.
        </p>
      </div>

      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select
            aria-label="Filter by module"
            value={moduleFilter}
            onChange={(e) => {
              setModuleFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All modules</option>
            <option value="auth">auth</option>
            <option value="staff">staff</option>
            <option value="settings">settings</option>
            <option value="catalog">catalog</option>
            <option value="users">users</option>
            <option value="wallet">wallet</option>
            <option value="stock">stock</option>
            <option value="orders">orders</option>
            <option value="order_bots">order_bots</option>
            <option value="fulfillment_groups">fulfillment_groups</option>
            <option value="support">support</option>
            <option value="payments">payments</option>
            <option value="reports">reports</option>
          </Select>

          <Input
            aria-label="Filter by staff email"
            placeholder="Staff email..."
            value={staffEmail}
            onChange={(e) => {
              setStaffEmail(e.target.value);
              setPage(1);
            }}
          />

          <Input
            aria-label="From date"
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(1);
            }}
          />

          <Input
            aria-label="To date"
            type="date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setPage(1);
            }}
          />
        </div>
      </Card>

      <Card>
        {auditQuery.isLoading ? (
          <div className="p-6 text-sm text-muted">Loading audit logs...</div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Timestamp</TableHead>
                  <TableHead>Actor</TableHead>
                  <TableHead>Module</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Target</TableHead>
                  <TableHead>Diff</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(auditQuery.data?.items ?? []).map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono text-xs tabular-nums text-muted">
                      {new Date(item.createdAt).toLocaleString()}
                    </TableCell>
                    <TableCell className="text-xs">{item.staffEmail}</TableCell>
                    <TableCell>
                      <Badge variant="default">{item.module}</Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{item.action}</TableCell>
                    <TableCell className="font-mono text-xs text-muted">
                      {item.targetId ?? '—'}
                    </TableCell>
                    <TableCell>
                      <Button variant="outline" size="sm" onClick={() => setSelected(item)}>
                        <Eye className="h-3.5 w-3.5" />
                        Inspect
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted">
              <span className="tabular-nums">
                Page {page} of {totalPages} ({total} events)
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
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>

      <AuditDiffDrawer entry={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
