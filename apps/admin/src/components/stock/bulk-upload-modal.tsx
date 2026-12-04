'use client';

import { bulkUploadStockSchema } from '@dsdukan/shared';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PackageView } from '@/components/catalog/package-modal';
import { ProductView } from '@/components/catalog/product-modal';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api-client';

export interface BulkPreviewResult {
  totalLines: number;
  uniqueValidCount: number;
  duplicateInBatchCount: number;
  alreadyInVaultCount: number;
  duplicatesSample: string[];
}

export interface BulkUploadResult {
  insertedCount: number;
  skippedDuplicatesCount: number;
  stockCountCached: number;
}

interface BulkUploadModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  products: ProductView[];
  initialProductId?: string;
  initialPackageId?: string;
  onUploaded: (result: BulkUploadResult) => void;
}

export function BulkUploadModal({
  open,
  onOpenChange,
  products,
  initialProductId,
  initialPackageId,
  onUploaded,
}: BulkUploadModalProps) {
  const [productId, setProductId] = useState('');
  const [packageId, setPackageId] = useState('');
  const [rawText, setRawText] = useState('');
  const [preview, setPreview] = useState<BulkPreviewResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      setProductId(initialProductId || products[0]?.id || '');
      setPackageId(initialPackageId || '');
      setRawText('');
      setPreview(null);
      setError(null);
    }
  }, [open, initialProductId, initialPackageId, products]);

  const packagesQuery = useQuery({
    queryKey: ['catalog', 'packages', 'bulk-modal', productId],
    enabled: open && Boolean(productId),
    queryFn: () => apiFetch<{ items: PackageView[] }>(`/catalog/packages?productId=${productId}`),
  });

  const packages = useMemo(() => packagesQuery.data?.items ?? [], [packagesQuery.data]);

  useEffect(() => {
    if (!open || !productId || !packagesQuery.isSuccess) return;
    if (packages.length === 0) {
      setPackageId('');
      return;
    }
    const stillValid = packages.some((pkg) => pkg.id === packageId);
    if (!stillValid) {
      setPackageId(packages[0]?.id ?? '');
    }
  }, [open, productId, packagesQuery.isSuccess, packages, packageId]);

  const validateInput = (): { packageId: string; rawText: string } | null => {
    const parsed = bulkUploadStockSchema.safeParse({
      packageId,
      rawText,
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(
        issue
          ? `${issue.path.join('.') || 'input'}: ${issue.message}`
          : 'Please select a package and enter stock lines',
      );
      return null;
    }
    return {
      packageId: parsed.data.packageId,
      rawText: parsed.data.rawText ?? '',
    };
  };

  const handlePreview = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const valid = validateInput();
    if (!valid) return;

    setBusy(true);
    try {
      const res = await apiFetch<BulkPreviewResult>('/stock/preview', {
        method: 'POST',
        body: JSON.stringify(valid),
      });
      setPreview(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to preview stock batch');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmUpload = async () => {
    setError(null);
    const valid = validateInput();
    if (!valid) return;

    setBusy(true);
    try {
      const res = await apiFetch<BulkUploadResult>('/stock/upload', {
        method: 'POST',
        body: JSON.stringify(valid),
      });
      onUploaded(res);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to upload stock batch');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Bulk Upload Stock Vault"
      description="Paste one credential or key per line. Secrets are encrypted with AES-256-GCM and deduplicated via SHA-256."
    >
      <form onSubmit={handlePreview} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="bulk-product" className="mb-1 block text-xs font-medium text-ink">
              AUTO_STOCK Product
            </label>
            <Select
              id="bulk-product"
              disabled={Boolean(preview)}
              value={productId}
              onChange={(e) => {
                setProductId(e.target.value);
                setPackageId('');
              }}
            >
              {products.length === 0 ? (
                <option value="">No AUTO_STOCK products</option>
              ) : (
                products.map((prod) => (
                  <option key={prod.id} value={prod.id}>
                    {prod.name}
                  </option>
                ))
              )}
            </Select>
          </div>

          <div>
            <label htmlFor="bulk-package" className="mb-1 block text-xs font-medium text-ink">
              Package
            </label>
            <Select
              id="bulk-package"
              disabled={Boolean(preview) || packages.length === 0}
              value={packageId}
              onChange={(e) => setPackageId(e.target.value)}
            >
              {packages.length === 0 ? (
                <option value="">No packages available</option>
              ) : (
                packages.map((pkg) => (
                  <option key={pkg.id} value={pkg.id}>
                    {pkg.name} ({pkg.stockCountCached} in stock)
                  </option>
                ))
              )}
            </Select>
          </div>
        </div>

        <div>
          <label htmlFor="bulk-stock-lines" className="mb-1 block text-xs font-medium text-ink">
            Credentials / codes (one per line)
          </label>
          <Textarea
            id="bulk-stock-lines"
            rows={7}
            disabled={Boolean(preview)}
            placeholder={'CODE-1111-2222\nCODE-3333-4444'}
            className="font-mono text-xs"
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
          />
        </div>

        {preview && (
          <div className="space-y-3 rounded-xl border border-border bg-[#0B1120] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-ink">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              <span>Deduplication Preview Summary</span>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs">
                <span className="text-muted">Total non-empty lines: </span>
                <span className="font-mono font-semibold text-ink">{preview.totalLines}</span>
              </div>
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 font-mono text-xs text-emerald-300">
                {`${preview.uniqueValidCount} ready to encrypt & insert`}
              </div>
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 font-mono text-xs text-amber-300">
                {`${preview.duplicateInBatchCount} duplicate in batch`}
              </div>
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 font-mono text-xs text-rose-300">
                {`${preview.alreadyInVaultCount} already in vault`}
              </div>
            </div>

            {preview.duplicatesSample.length > 0 && (
              <div className="rounded-lg border border-border/80 bg-[#070B14] p-2.5 text-[11px] text-slate-300">
                <div className="mb-1 flex items-center gap-1.5 text-amber-300">
                  <AlertCircle className="h-3.5 w-3.5" />
                  <span>Duplicate sample (masked):</span>
                </div>
                <p className="font-mono text-slate-400">
                  {preview.duplicatesSample.join(', ')}
                </p>
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {!preview ? (
            <Button type="submit" disabled={busy || !packageId}>
              {busy ? 'Analyzing...' : 'Preview Batch'}
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setPreview(null)}
              >
                Edit Lines
              </Button>
              <Button
                disabled={busy || preview.uniqueValidCount === 0}
                onClick={() => void handleConfirmUpload()}
              >
                <Upload className="h-3.5 w-3.5" />
                {busy ? 'Uploading...' : 'Confirm Upload'}
              </Button>
            </>
          )}
        </div>
      </form>
    </Dialog>
  );
}
