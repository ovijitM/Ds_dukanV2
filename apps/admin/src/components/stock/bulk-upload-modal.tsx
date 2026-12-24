'use client';

import {
  LoadedAccountKind,
  XBOX_DEFAULT_SECOND_MAIL_LINK,
  bulkUploadStockSchema,
  getLoadedAccountWarrantyHours,
  parseLoadedAccountLine,
  resolveLoadedAccountKind,
  serializeLoadedAccountPayload,
} from '@dsdukan/shared';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Plus, Trash2, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PackageView } from '@/components/catalog/package-modal';
import { ProductView } from '@/components/catalog/product-modal';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/cn';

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

interface LoadedAccountFormRow {
  email: string;
  password: string;
  codeCollectLink: string;
  secondMailLink: string;
  verificationKey: string;
}

function createEmptyRow(xboxDefaultLink = XBOX_DEFAULT_SECOND_MAIL_LINK): LoadedAccountFormRow {
  return {
    email: '',
    password: '',
    codeCollectLink: '',
    secondMailLink: xboxDefaultLink,
    verificationKey: '',
  };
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
  const [uploadTab, setUploadTab] = useState<'form' | 'bulk'>('form');
  const [rows, setRows] = useState<LoadedAccountFormRow[]>([createEmptyRow()]);
  const [xboxDefaultLink, setXboxDefaultLink] = useState(XBOX_DEFAULT_SECOND_MAIL_LINK);
  const [preview, setPreview] = useState<BulkPreviewResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wasOpenRef = useRef(false);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === productId) ?? null,
    [products, productId],
  );

  const loadedKind: LoadedAccountKind | null = useMemo(
    () => (selectedProduct ? resolveLoadedAccountKind(selectedProduct) : null),
    [selectedProduct],
  );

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
      setUploadTab('form');
      setXboxDefaultLink(XBOX_DEFAULT_SECOND_MAIL_LINK);
      setRows([createEmptyRow(XBOX_DEFAULT_SECOND_MAIL_LINK)]);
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

  const buildPayloadLines = (): { ok: true; rawText: string } | { ok: false; error: string } => {
    if (!loadedKind) {
      return { ok: true, rawText };
    }

    if (uploadTab === 'form') {
      const serialized: string[] = [];
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i]!;
        const email = row.email.trim();
        const password = row.password.trim();
        const codeCollectLink = row.codeCollectLink.trim();
        const secondMailLink =
          row.secondMailLink.trim() || xboxDefaultLink.trim() || XBOX_DEFAULT_SECOND_MAIL_LINK;
        const verificationKey = row.verificationKey.trim();

        const isRowBlank =
          loadedKind === 'itunes'
            ? !email && !password && !codeCollectLink
            : loadedKind === 'xbox'
              ? !email && !password
              : !email && !verificationKey;
        if (isRowBlank && rows.length > 1) {
          continue;
        }

        if (loadedKind === 'itunes') {
          if (!email || !password || !codeCollectLink) {
            return {
              ok: false,
              error: `Account #${i + 1}: Email, Password, and Code Collect Link are all required.`,
            };
          }
          serialized.push(
            serializeLoadedAccountPayload({
              __loadedAccount: 'itunes',
              email,
              password,
              codeCollectLink,
            }),
          );
        } else if (loadedKind === 'xbox') {
          if (!email || !password) {
            return {
              ok: false,
              error: `Account #${i + 1}: Email and Password are required.`,
            };
          }
          serialized.push(
            serializeLoadedAccountPayload({
              __loadedAccount: 'xbox',
              email,
              password,
              secondMailLink,
            }),
          );
        } else {
          if (!email || !verificationKey) {
            return {
              ok: false,
              error: `Account #${i + 1}: Email and Verification Key are required.`,
            };
          }
          serialized.push(
            serializeLoadedAccountPayload({
              __loadedAccount: 'psn',
              email,
              verificationKey,
            }),
          );
        }
      }

      if (serialized.length === 0) {
        return { ok: false, error: 'Please fill in at least one account.' };
      }
      return { ok: true, rawText: serialized.join('\n') };
    }

    // Bulk Paste tab for Loaded Accounts
    const lines = rawText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length === 0) {
      return { ok: false, error: 'Please paste at least one account line.' };
    }
    const serialized: string[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const parsed = parseLoadedAccountLine(loadedKind, lines[i]!, xboxDefaultLink.trim());
      if (!parsed.ok) {
        return { ok: false, error: `Line ${i + 1}: ${parsed.error}` };
      }
      serialized.push(serializeLoadedAccountPayload(parsed.payload));
    }
    return { ok: true, rawText: serialized.join('\n') };
  };

  const validateInput = (): { packageId: string; rawText: string } | null => {
    const built = buildPayloadLines();
    if (!built.ok) {
      setError(built.error);
      return null;
    }

    const parsed = bulkUploadStockSchema.safeParse({
      packageId,
      rawText: built.rawText,
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(
        issue
          ? `${issue.path.join('.') || 'input'}: ${issue.message}`
          : 'Please select a package and enter stock items',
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

  const updateRow = (index: number, patch: Partial<LoadedAccountFormRow>) => {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const kindLabel =
    loadedKind === 'itunes'
      ? 'iTunes Loaded Account'
      : loadedKind === 'xbox'
        ? 'Xbox Loaded Account'
        : loadedKind === 'psn'
          ? 'PSN Loaded Account'
          : null;

  const bulkPlaceholder =
    loadedKind === 'itunes'
      ? 'user1@yahoo.com | Pass1234 | https://8x-sms.com/api/public/message?key=abc\nuser2@yahoo.com | Pass5678 | https://8x-sms.com/api/public/message?key=xyz'
      : loadedKind === 'xbox'
        ? 'xbox1@outlook.com | Pass1234\nxbox2@outlook.com | Pass5678 | http://mail.hc0210.top/mail/'
        : loadedKind === 'psn'
          ? 'psn1@gmail.com | VERIFY-KEY-1111\npsn2@gmail.com | VERIFY-KEY-2222'
          : 'CODE-1111-2222\nCODE-3333-4444';

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Upload Stock Vault"
      description="Secrets are encrypted with AES-256-GCM and deduplicated via SHA-256."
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
                setError(null);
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

        {loadedKind && kindLabel ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-[#0B1120] px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-ink">{kindLabel}</span>
                <Badge variant="warning">
                  {getLoadedAccountWarrantyHours(loadedKind)}h Warranty
                </Badge>
              </div>
              <div className="inline-flex rounded-lg border border-border bg-surface p-0.5 text-xs">
                <button
                  type="button"
                  disabled={Boolean(preview)}
                  onClick={() => {
                    setUploadTab('form');
                    setError(null);
                  }}
                  className={cn(
                    'rounded-md px-2.5 py-1 font-medium transition-colors',
                    uploadTab === 'form'
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'text-muted hover:text-ink',
                  )}
                >
                  Structured Form
                </button>
                <button
                  type="button"
                  disabled={Boolean(preview)}
                  onClick={() => {
                    setUploadTab('bulk');
                    setError(null);
                  }}
                  className={cn(
                    'rounded-md px-2.5 py-1 font-medium transition-colors',
                    uploadTab === 'bulk'
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'text-muted hover:text-ink',
                  )}
                >
                  Bulk Paste
                </button>
              </div>
            </div>

            {uploadTab === 'form' ? (
              <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
                {rows.map((row, idx) => (
                  <div
                    key={idx}
                    className="space-y-2.5 rounded-xl border border-border bg-[#0B1120] p-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                        Account #{idx + 1}
                      </span>
                      {rows.length > 1 && !preview && (
                        <button
                          type="button"
                          onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                          className="inline-flex items-center gap-1 text-[11px] text-rose-400 hover:text-rose-300"
                        >
                          <Trash2 className="h-3 w-3" />
                          Remove
                        </button>
                      )}
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-muted">
                          {loadedKind === 'itunes' ? 'iCloud Mail (Email)' : 'Email'}
                        </label>
                        <Input
                          disabled={Boolean(preview)}
                          placeholder="account@example.com"
                          className="font-mono text-xs"
                          value={row.email}
                          onChange={(e) => updateRow(idx, { email: e.target.value })}
                        />
                      </div>

                      {loadedKind === 'psn' ? (
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-muted">
                            Verification Key
                          </label>
                          <Input
                            disabled={Boolean(preview)}
                            placeholder="Enter verification key"
                            className="font-mono text-xs"
                            value={row.verificationKey}
                            onChange={(e) => updateRow(idx, { verificationKey: e.target.value })}
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-muted">
                            Password
                          </label>
                          <Input
                            disabled={Boolean(preview)}
                            placeholder="Account password"
                            className="font-mono text-xs"
                            value={row.password}
                            onChange={(e) => updateRow(idx, { password: e.target.value })}
                          />
                        </div>
                      )}
                    </div>

                    {loadedKind === 'itunes' && (
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-muted">
                          Code Collect Link
                        </label>
                        <Input
                          disabled={Boolean(preview)}
                          placeholder="https://8x-sms.com/api/public/message?key=..."
                          className="font-mono text-xs"
                          value={row.codeCollectLink}
                          onChange={(e) => updateRow(idx, { codeCollectLink: e.target.value })}
                        />
                      </div>
                    )}

                    {loadedKind === 'xbox' && (
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-muted">
                          2nd Mail Login Link (Default pre-filled)
                        </label>
                        <Input
                          disabled={Boolean(preview)}
                          className="font-mono text-xs"
                          value={row.secondMailLink}
                          onChange={(e) => updateRow(idx, { secondMailLink: e.target.value })}
                        />
                      </div>
                    )}
                  </div>
                ))}

                {!preview && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setRows((prev) => [...prev, createEmptyRow(xboxDefaultLink)])}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Another Account
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {loadedKind === 'xbox' && (
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted">
                      Default 2nd Mail Login Link (applied automatically when omitted)
                    </label>
                    <Input
                      disabled={Boolean(preview)}
                      className="font-mono text-xs"
                      value={xboxDefaultLink}
                      onChange={(e) => setXboxDefaultLink(e.target.value)}
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="bulk-stock-lines"
                    className="mb-1 block text-xs font-medium text-ink"
                  >
                    {loadedKind === 'itunes'
                      ? 'One per line: Email | Password | Code Collect Link'
                      : loadedKind === 'xbox'
                        ? 'One per line: Email | Password (optional: | 2nd Mail Login Link)'
                        : 'One per line: Email | Verification Key'}
                  </label>
                  <Textarea
                    id="bulk-stock-lines"
                    rows={6}
                    disabled={Boolean(preview)}
                    placeholder={bulkPlaceholder}
                    className="font-mono text-xs"
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>
        ) : (
          <div>
            <label htmlFor="bulk-stock-lines" className="mb-1 block text-xs font-medium text-ink">
              Credentials / codes (one per line)
            </label>
            <Textarea
              id="bulk-stock-lines"
              rows={7}
              disabled={Boolean(preview)}
              placeholder={bulkPlaceholder}
              className="font-mono text-xs"
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
            />
          </div>
        )}

        {preview && (
          <div className="space-y-3 rounded-xl border border-border bg-[#0B1120] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-ink">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              <span>Deduplication Preview Summary</span>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs">
                <span className="text-muted">Total accounts / lines: </span>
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
              <Button variant="outline" disabled={busy} onClick={() => setPreview(null)}>
                Edit Items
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
