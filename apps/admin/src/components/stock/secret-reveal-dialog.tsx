'use client';

import { Permission, StockItemStatus } from '@dsdukan/shared';
import { useQuery } from '@tanstack/react-query';
import { Check, Copy, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';

export interface StockItemView {
  id: string;
  productId: string;
  packageId: string;
  maskedPreview: string;
  status: StockItemStatus;
  orderId: string | null;
  orderCode?: string;
  uploadedByStaffId: string;
  assignedAt: string | null;
  createdAt: string;
}

interface SecretRevealDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item: StockItemView | null;
}

export function SecretRevealDialog({
  open,
  onOpenChange,
  item,
}: SecretRevealDialogProps) {
  const { can } = usePermissions();
  const canReveal = can(Permission.STOCK_VIEW_SECRET);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCopyTimer = useCallback(() => {
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    clearCopyTimer();
    setCopied(false);
    setCopyError(null);
  }, [open, item?.id, clearCopyTimer]);

  useEffect(() => clearCopyTimer, [clearCopyTimer]);

  const revealQuery = useQuery({
    queryKey: ['stock-reveal', item?.id],
    enabled: open && Boolean(item?.id) && canReveal,
    staleTime: 0,
    gcTime: 0,
    queryFn: () =>
      apiFetch<{ id: string; plaintext: string }>(`/stock/${item?.id}/reveal`),
  });

  const handleCopy = async () => {
    const secret = revealQuery.data?.plaintext;
    if (!secret) return;
    clearCopyTimer();
    setCopyError(null);
    if (!navigator.clipboard?.writeText) {
      setCopied(false);
      setCopyError('Clipboard access is unavailable in this browser.');
      return;
    }
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      copyTimerRef.current = setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      setCopied(false);
      setCopyError('Unable to copy secret to clipboard.');
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Decrypted Stock Credential"
      description={
        item ? `Masked preview: ${item.maskedPreview} · Status: ${item.status}` : undefined
      }
    >
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <p>
            Every secret reveal is recorded in the immutable audit log with your staff ID and
            timestamp.
          </p>
        </div>

        {!canReveal ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 p-3 text-xs text-rose-300">
            Missing permission: {Permission.STOCK_VIEW_SECRET}
          </div>
        ) : revealQuery.isLoading ? (
          <div className="rounded-xl border border-border bg-[#0B1120] p-4 text-xs text-muted">
            Decrypting credential...
          </div>
        ) : revealQuery.isError || !revealQuery.data ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 p-3 text-xs text-rose-300">
            Unable to decrypt this stock item.
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-xs font-medium text-ink">Plaintext secret</p>
            <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-[#070B14] px-3.5 py-3">
              <code className="select-all break-all font-mono text-sm text-emerald-300">
                {revealQuery.data.plaintext}
              </code>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleCopy()}
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </>
                )}
              </Button>
            </div>
            {copyError && <p className="text-xs text-rose-400">{copyError}</p>}
          </div>
        )}

        <div className="flex justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
