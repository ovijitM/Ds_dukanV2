'use client';

import { FulfillmentMode, Permission, StockItemStatus } from '@dsdukan/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Eye, KeyRound, Plus, ShieldOff, RotateCcw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CustomEmojiBadge } from '@/components/catalog/custom-emoji-badge';
import { PackageView } from '@/components/catalog/package-modal';
import { ProductView } from '@/components/catalog/product-modal';
import { BulkUploadModal, BulkUploadResult } from '@/components/stock/bulk-upload-modal';
import { SecretRevealDialog, StockItemView } from '@/components/stock/secret-reveal-dialog';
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
import { ApiError, apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';

interface StockPageResponse {
  items: StockItemView[];
  total: number;
  page: number;
  limit: number;
}

function stockStatusVariant(
  status: StockItemStatus,
): 'success' | 'warning' | 'info' | 'danger' {
  switch (status) {
    case StockItemStatus.AVAILABLE:
      return 'success';
    case StockItemStatus.RESERVED:
      return 'warning';
    case StockItemStatus.SOLD:
      return 'info';
    case StockItemStatus.INVALID:
      return 'danger';
  }
}

export default function StockPage() {
  const { can } = usePermissions();
  const allowed = can(Permission.STOCK_UPLOAD);
  const canViewSecret = can(Permission.STOCK_VIEW_SECRET);
  const queryClient = useQueryClient();

  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedPackageId, setSelectedPackageId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [orderIdFilter, setOrderIdFilter] = useState('');
  const [page, setPage] = useState(1);

  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [revealItem, setRevealItem] = useState<StockItemView | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const productsQuery = useQuery({
    queryKey: ['catalog', 'products'],
    enabled: allowed,
    queryFn: () => apiFetch<{ items: ProductView[] }>('/catalog/products'),
  });

  const autoStockProducts = useMemo(
    () =>
      (productsQuery.data?.items ?? []).filter(
        (product) => product.fulfillmentMode === FulfillmentMode.AUTO_STOCK,
      ),
    [productsQuery.data],
  );

  const packagesQuery = useQuery({
    queryKey: ['catalog', 'packages'],
    enabled: allowed,
    queryFn: () => apiFetch<{ items: PackageView[] }>('/catalog/packages'),
  });

  const autoStockPackages = useMemo(() => {
    const allowedProductIds = new Set(autoStockProducts.map((p) => p.id));
    return (packagesQuery.data?.items ?? []).filter((pkg) =>
      allowedProductIds.has(pkg.productId),
    );
  }, [packagesQuery.data, autoStockProducts]);

  const packagesForDropdown = useMemo(
    () =>
      selectedProductId
        ? autoStockPackages.filter((pkg) => pkg.productId === selectedProductId)
        : autoStockPackages,
    [autoStockPackages, selectedProductId],
  );

  const packageById = useMemo(() => {
    const map = new Map<string, PackageView>();
    for (const pkg of autoStockPackages) {
      map.set(pkg.id, pkg);
    }
    return map;
  }, [autoStockPackages]);

  const trimmedOrderId = orderIdFilter.trim();
  const isValidOrderId = /^[a-fA-F0-9]{24}$/.test(trimmedOrderId);
  const appliedOrderId = isValidOrderId ? trimmedOrderId : '';
  const hasIncompleteOrderId = trimmedOrderId.length > 0 && !isValidOrderId;

  const queryParams = new URLSearchParams({
    page: String(page),
    limit: '20',
  });
  if (selectedProductId) queryParams.set('productId', selectedProductId);
  if (selectedPackageId) queryParams.set('packageId', selectedPackageId);
  if (statusFilter) queryParams.set('status', statusFilter);
  if (appliedOrderId) queryParams.set('orderId', appliedOrderId);

  const stockQuery = useQuery({
    queryKey: ['stock', selectedProductId, selectedPackageId, statusFilter, appliedOrderId, page],
    enabled: allowed,
    queryFn: () => apiFetch<StockPageResponse>(`/stock?${queryParams.toString()}`),
  });

  const updateStatusMutation = useMutation({
    mutationFn: ({
      id,
      status,
    }: {
      id: string;
      status: StockItemStatus.AVAILABLE | StockItemStatus.INVALID;
    }) =>
      apiFetch<StockItemView>(`/stock/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog', 'packages'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiError ? err.message : 'Unable to update stock status');
    },
  });

  if (!allowed) {
    return <AccessDenied requiredPermission={Permission.STOCK_UPLOAD} />;
  }

  const items = stockQuery.data?.items ?? [];
  const total = stockQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 20));
  const modalInitialProductId =
    selectedProductId ||
    (selectedPackageId ? packageById.get(selectedPackageId)?.productId : undefined) ||
    autoStockProducts[0]?.id ||
    '';

  const handleUploaded = (result: BulkUploadResult) => {
    setActionError(null);
    setBanner(
      `Inserted ${result.insertedCount} items (${result.skippedDuplicatesCount} duplicates skipped). Cached stock: ${result.stockCountCached}.`,
    );
    void queryClient.invalidateQueries({ queryKey: ['stock'] });
    void queryClient.invalidateQueries({ queryKey: ['catalog', 'packages'] });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Encrypted stock vault</h1>
          <p className="mt-1 text-sm text-muted">
            Manage AES-256-GCM encrypted credentials for AUTO_STOCK packages.
          </p>
        </div>

        <Button
          disabled={autoStockProducts.length === 0}
          onClick={() => setUploadModalOpen(true)}
        >
          <Plus className="h-4 w-4" />
          Bulk Upload
        </Button>
      </div>

      {banner && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{banner}</span>
        </div>
      )}

      {actionError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-4 py-2.5 text-xs text-rose-300">
          {actionError}
        </div>
      )}

      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-4 sm:items-start">
          <Select
            aria-label="Filter by product"
            value={selectedProductId}
            onChange={(e) => {
              setSelectedProductId(e.target.value);
              setSelectedPackageId('');
              setPage(1);
            }}
          >
            <option value="">All AUTO_STOCK products</option>
            {autoStockProducts.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name}
              </option>
            ))}
          </Select>

          <Select
            aria-label="Filter by package"
            value={selectedPackageId}
            onChange={(e) => {
              setSelectedPackageId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All packages</option>
            {packagesForDropdown.map((pkg) => (
              <option key={pkg.id} value={pkg.id}>
                {pkg.name} ({pkg.stockCountCached})
              </option>
            ))}
          </Select>

          <Select
            aria-label="Filter by stock status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            {Object.values(StockItemStatus).map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </Select>

          <div className="space-y-1">
            <Input
              aria-label="Filter by order ID"
              placeholder="Order ID..."
              className="font-mono text-xs"
              value={orderIdFilter}
              onChange={(e) => {
                setOrderIdFilter(e.target.value);
                setPage(1);
              }}
            />
            {hasIncompleteOrderId && (
              <p className="text-[11px] text-amber-300/90">
                Enter full 24-character Order ID to filter
              </p>
            )}
          </div>
        </div>
      </Card>

      <Card>
        {stockQuery.isLoading ? (
          <div className="p-6 text-sm text-muted">Loading encrypted vault...</div>
        ) : stockQuery.isError ? (
          <div className="p-6 text-sm text-rose-400">Failed to load stock vault items.</div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 p-10 text-center">
            <KeyRound className="h-6 w-6 text-slate-500" />
            <p className="text-sm font-medium text-ink">No stock items match your filters</p>
            <p className="text-xs text-muted">
              Use Bulk Upload to add encrypted keys or codes to an AUTO_STOCK package.
            </p>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Masked Credential</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Package</TableHead>
                <TableHead>Order</TableHead>
                <TableHead>Added</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => {
                const pkg = packageById.get(item.packageId);
                return (
                  <TableRow key={item.id}>
                    <TableCell>
                      <span className="font-mono text-xs text-ink">{item.maskedPreview}</span>
                    </TableCell>
                    <TableCell>
                      <Badge variant={stockStatusVariant(item.status)}>{item.status}</Badge>
                    </TableCell>
                    <TableCell className="text-xs text-slate-300">
                      {pkg ? (
                        <span className="inline-flex items-center gap-1.5">
                          <CustomEmojiBadge
                            customEmojiId={pkg.customEmojiId}
                            fallbackEmoji={pkg.fallbackEmoji}
                            size="sm"
                          />
                          <span>{pkg.name}</span>
                        </span>
                      ) : (
                        <span className="font-mono text-muted">{item.packageId}</span>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted">
                      {item.orderCode ?? item.orderId ?? '—'}
                    </TableCell>
                    <TableCell className="text-xs text-muted">
                      {new Date(item.createdAt).toLocaleString()}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-2">
                        {canViewSecret && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setRevealItem(item)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Reveal Secret
                          </Button>
                        )}
                        {item.status === StockItemStatus.AVAILABLE && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={updateStatusMutation.isPending}
                            onClick={() =>
                              updateStatusMutation.mutate({
                                id: item.id,
                                status: StockItemStatus.INVALID,
                              })
                            }
                          >
                            <ShieldOff className="h-3.5 w-3.5" />
                            Mark Invalid
                          </Button>
                        )}
                        {item.status === StockItemStatus.INVALID && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={updateStatusMutation.isPending}
                            onClick={() =>
                              updateStatusMutation.mutate({
                                id: item.id,
                                status: StockItemStatus.AVAILABLE,
                              })
                            }
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Restore
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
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

      <BulkUploadModal
        open={uploadModalOpen}
        onOpenChange={setUploadModalOpen}
        products={autoStockProducts}
        initialProductId={modalInitialProductId}
        initialPackageId={selectedPackageId}
        onUploaded={handleUploaded}
      />

      <SecretRevealDialog
        open={Boolean(revealItem)}
        onOpenChange={(open) => {
          if (!open) setRevealItem(null);
        }}
        item={revealItem}
      />
    </div>
  );
}
