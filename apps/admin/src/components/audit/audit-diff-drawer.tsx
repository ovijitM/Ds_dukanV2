'use client';

import { X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

export interface AuditLogItem {
  id: string;
  staffId: string;
  staffEmail: string;
  action: string;
  module: string;
  targetId?: string;
  beforeSnapshot?: unknown;
  afterSnapshot?: unknown;
  ipAddress?: string;
  userAgent?: string;
  createdAt: string;
}

interface AuditDiffDrawerProps {
  entry: AuditLogItem | null;
  onClose: () => void;
}

export function AuditDiffDrawer({ entry, onClose }: AuditDiffDrawerProps) {
  if (!entry) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Audit diff inspection"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-2xl flex-col border-l border-border bg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-semibold text-ink">{entry.action}</h3>
              <Badge variant="info">{entry.module}</Badge>
            </div>
            <p className="mt-0.5 font-mono text-xs text-muted">
              {entry.staffEmail} · {new Date(entry.createdAt).toLocaleString()}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close drawer"
            onClick={onClose}
            className="rounded-lg p-1 text-muted transition-colors hover:bg-slate-800 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="grid gap-3 rounded-xl border border-border bg-[#0B1120] p-3 text-xs sm:grid-cols-2">
            <div>
              <span className="text-muted">Target ID: </span>
              <span className="font-mono text-ink">{entry.targetId ?? '—'}</span>
            </div>
            <div>
              <span className="text-muted">IP Address: </span>
              <span className="font-mono text-ink">{entry.ipAddress ?? '—'}</span>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <p className="mb-1.5 text-xs font-semibold text-ink">Before snapshot</p>
              <pre className="max-h-[420px] overflow-auto rounded-xl border border-border bg-[#070B14] p-3 font-mono text-[11px] text-slate-200">
                {entry.beforeSnapshot !== undefined
                  ? JSON.stringify(entry.beforeSnapshot, null, 2)
                  : 'null'}
              </pre>
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold text-ink">After snapshot</p>
              <pre className="max-h-[420px] overflow-auto rounded-xl border border-border bg-[#070B14] p-3 font-mono text-[11px] text-emerald-300">
                {entry.afterSnapshot !== undefined
                  ? JSON.stringify(entry.afterSnapshot, null, 2)
                  : 'null'}
              </pre>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
