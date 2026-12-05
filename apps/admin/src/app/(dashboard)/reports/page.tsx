'use client';

import { Permission, ReportType } from '@dsdukan/shared';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ReportPageResponse, ReportTable } from '@/components/reports/report-table';
import { AccessDenied } from '@/components/ui/access-denied';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';
import { cn } from '@/lib/cn';

const REPORT_TABS: { id: ReportType; label: string; requiresAudit?: boolean }[] = [
  { id: 'orders', label: 'Orders' },
  { id: 'sales_margin', label: 'Sales & Margin' },
  { id: 'deposits', label: 'Deposits' },
  { id: 'wallet_transactions', label: 'Wallet Ledger' },
  { id: 'product_performance', label: 'Product Performance' },
  { id: 'fulfillment_sla', label: 'Fulfillment SLA' },
  { id: 'audit_logs', label: 'Audit Logs', requiresAudit: true },
];

export default function ReportsPage() {
  const { can } = usePermissions();
  const canReports = can(Permission.REPORTS_VIEW_EXPORT);
  const canAudit = can(Permission.AUDIT_VIEW);

  const visibleTabs = useMemo(
    () => REPORT_TABS.filter((tab) => !tab.requiresAudit || canAudit),
    [canAudit],
  );

  const [activeType, setActiveType] = useState<ReportType>('sales_margin');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const queryParams = new URLSearchParams({
    page: String(page),
    limit: '25',
  });
  if (fromDate) queryParams.set('from', new Date(fromDate).toISOString());
  if (toDate) queryParams.set('to', new Date(`${toDate}T23:59:59.999Z`).toISOString());

  const reportQuery = useQuery({
    queryKey: ['reports', activeType, fromDate, toDate, page],
    enabled: canReports,
    queryFn: () => apiFetch<ReportPageResponse>(`/reports/${activeType}?${queryParams.toString()}`),
  });

  if (!canReports) {
    return <AccessDenied requiredPermission={Permission.REPORTS_VIEW_EXPORT} />;
  }

  const handleExportCsv = async () => {
    setExporting(true);
    setExportError(null);
    try {
      const exportParams = new URLSearchParams();
      if (fromDate) exportParams.set('from', new Date(fromDate).toISOString());
      if (toDate) exportParams.set('to', new Date(`${toDate}T23:59:59.999Z`).toISOString());
      const qs = exportParams.toString();
      const url = `/api/v1/reports/${activeType}/export.csv${qs ? `?${qs}` : ''}`;
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) {
        throw new Error(`Export failed (${res.status})`);
      }
      const csvText = await res.text();
      if (typeof window !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
        const downloadUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = downloadUrl;
        link.download = `dsdukan-${activeType}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(downloadUrl);
      }
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Failed to export CSV');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-ink">Financial &amp; Operations Reports</h1>
          <p className="mt-1 text-sm text-muted">
            Exact 4-decimal USDT aggregations, fulfillment SLAs, and formula-safe CSV exports.
          </p>
        </div>

        <Button variant="primary" disabled={exporting} onClick={() => void handleExportCsv()}>
          <Download className="h-4 w-4" />
          {exporting ? 'Exporting...' : 'Export CSV'}
        </Button>
      </div>

      {exportError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          {exportError}
        </div>
      )}

      <Card className="space-y-4 p-4">
        <div className="flex flex-wrap gap-2">
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveType(tab.id);
                setPage(1);
              }}
              className={cn(
                'rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors',
                activeType === tab.id
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
                  : 'border-border bg-[#0B1120] text-slate-300 hover:border-slate-600',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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

      <ReportTable
        data={reportQuery.data}
        isLoading={reportQuery.isLoading}
        page={page}
        onPageChange={setPage}
      />
    </div>
  );
}
