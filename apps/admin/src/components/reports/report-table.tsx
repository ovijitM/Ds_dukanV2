'use client';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/cn';

export interface ReportColumnDef {
  key: string;
  label: string;
  numeric?: boolean;
}

export interface ReportPageResponse {
  type: string;
  summary: Record<string, string | number>;
  columns: ReportColumnDef[];
  items: Record<string, string | number | null>[];
  total: number;
  page: number;
  limit: number;
}

function formatSummaryLabel(key: string): string {
  const hasUsdt = key.endsWith('Usdt');
  const base = hasUsdt ? key.slice(0, -4) : key;
  const spaced = base
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (c) => c.toUpperCase())
    .trim();
  return hasUsdt ? `${spaced} (USDT)` : spaced;
}

interface ReportTableProps {
  data?: ReportPageResponse;
  isLoading: boolean;
  page: number;
  onPageChange: (nextPage: number) => void;
}

export function ReportTable({ data, isLoading, page, onPageChange }: ReportTableProps) {
  const total = data?.total ?? 0;
  const limit = data?.limit ?? 25;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const summaryEntries = Object.entries(data?.summary ?? {});

  return (
    <div className="space-y-4">
      {summaryEntries.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {summaryEntries.map(([key, value]) => (
            <Card key={key} className="border-border bg-surface p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {formatSummaryLabel(key)}
              </p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-emerald-400">
                {String(value)}
              </p>
            </Card>
          ))}
        </div>
      )}

      <Card>
        {isLoading ? (
          <div className="p-6 text-sm text-muted">Loading report data...</div>
        ) : !data || data.items.length === 0 ? (
          <div className="p-6 text-sm text-muted">No rows match the selected filters.</div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  {data.columns.map((col) => (
                    <TableHead key={col.key}>{col.label}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row, index) => (
                  <TableRow key={index}>
                    {data.columns.map((col) => (
                      <TableCell
                        key={col.key}
                        className={cn(
                          'text-xs',
                          col.numeric && 'font-mono font-medium tabular-nums text-emerald-400',
                        )}
                      >
                        {row[col.key] === null || row[col.key] === undefined ? '—' : String(row[col.key])}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted">
              <span className="tabular-nums">
                Page {page} of {totalPages} ({total} rows)
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => onPageChange(Math.max(1, page - 1))}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => onPageChange(page + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
