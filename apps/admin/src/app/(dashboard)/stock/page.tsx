'use client';

import { FulfillmentMode, Permission, ProductType, StockItemStatus } from '@dsdukan/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Eye,
  KeyRound,
  Layers,
  Package as PackageIcon,
  Plus,
  RotateCcw,
  Search,
  ShieldOff,
  Trash2,
  Upload,
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { PackageView } from '@/components/catalog/package-modal';
import { ProductView } from '@/components/catalog/product-modal';
import { BulkUploadModal, BulkUploadResult } from '@/components/stock/bulk-upload-modal';
import { SecretRevealDialog, StockItemView } from '@/components/stock/secret-reveal-dialog';
import { AccessDenied } from '@/components/ui/access-denied';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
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
import { cn } from '@/lib/cn';

interface StockPageResponse {
  items: StockItemView[];
  total: number;
  page: number;
  limit: number;
}

type ProductTypeTab = 'ALL' | 'GIFT_CARD' | 'LOADED_ACCOUNT' | 'DIGITAL_STOCK';
type StockLevelFilter = 'ALL' | 'IN_STOCK' | 'LOW_OR_EMPTY';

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

function productTypeBadge(type: ProductType): { label: string; variant: 'info' | 'warning' | 'default' } {
  switch (type) {
    case ProductType.GIFT_CARD:
      return { label: 'Gift Card', variant: 'info' };
    case ProductType.LOADED_ACCOUNT:
      return { label: 'Loaded Account', variant: 'warning' };
    default:
      return { label: 'Voucher / Key', variant: 'default' };
  }
}

function stockCountTone(count: number): string {
  if (count <= 0) return 'border-rose-500/35 bg-rose-950/35 text-rose-300';
  if (count <= 3) return 'border-amber-500/35 bg-amber-500/15 text-amber-200';
  return 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300';
}

function StockPageContent() {
  const { can } = usePermissions();
  const allowed = can(Permission.STOCK_UPLOAD);
  const canViewSecret = can(Permission.STOCK_VIEW_SECRET);
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const initialProductParam = searchParams.get('productId') ?? '';
  const initialPackageParam = searchParams.get('packageId') ?? '';
  const initialLevelParam = searchParams.get('level');
  const initialUploadParam = searchParams.get('upload') === '1';
  const handledAutoUploadRef = useRef(false);

  // Navigation & filters
  const [selectedProductId, setSelectedProductId] = useState(initialProductParam);
  const [selectedPackageId, setSelectedPackageId] = useState(initialPackageParam);
  const [cardSearch, setCardSearch] = useState('');
  const [typeTab, setTypeTab] = useState<ProductTypeTab>('ALL');
  const [stockLevelFilter, setStockLevelFilter] = useState<StockLevelFilter>(
    initialLevelParam === 'LOW_OR_EMPTY' || initialLevelParam === 'IN_STOCK'
      ? initialLevelParam
      : 'ALL',
  );

  // Detail table filters
  const [statusFilter, setStatusFilter] = useState('');
  const [orderIdFilter, setOrderIdFilter] = useState('');
  const [page, setPage] = useState(1);

  // Modals & notices
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadPresetProductId, setUploadPresetProductId] = useState('');
  const [uploadPresetPackageId, setUploadPresetPackageId] = useState('');
  const [revealItem, setRevealItem] = useState<StockItemView | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StockItemView | null>(null);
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

  useEffect(() => {
    if (initialProductParam) {
      setSelectedProductId(initialProductParam);
    }
    if (initialPackageParam) {
      setSelectedPackageId(initialPackageParam);
    }
    if (initialLevelParam === 'LOW_OR_EMPTY' || initialLevelParam === 'IN_STOCK') {
      setStockLevelFilter(initialLevelParam);
    }
  }, [initialProductParam, initialPackageParam, initialLevelParam]);

  useEffect(() => {
    if (!initialUploadParam || handledAutoUploadRef.current || autoStockProducts.length === 0) {
      return;
    }
    handledAutoUploadRef.current = true;
    setUploadPresetProductId(initialProductParam || autoStockProducts[0]?.id || '');
    setUploadPresetPackageId(initialPackageParam || '');
    setUploadModalOpen(true);
  }, [initialUploadParam, initialProductParam, initialPackageParam, autoStockProducts]);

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

  const packagesByProductId = useMemo(() => {
    const map = new Map<string, PackageView[]>();
    for (const pkg of autoStockPackages) {
      const list = map.get(pkg.productId) ?? [];
      list.push(pkg);
      map.set(pkg.productId, list);
    }
    return map;
  }, [autoStockPackages]);

  const packageById = useMemo(() => {
    const map = new Map<string, PackageView>();
    for (const pkg of autoStockPackages) {
      map.set(pkg.id, pkg);
    }
    return map;
  }, [autoStockPackages]);

  const productCards = useMemo(() => {
    const needle = cardSearch.trim().toLowerCase();
    return autoStockProducts
      .map((product) => {
        const pkgs = packagesByProductId.get(product.id) ?? [];
        const totalStock = pkgs.reduce((sum, pkg) => sum + (pkg.stockCountCached ?? 0), 0);
        const lowCount = pkgs.filter(
          (pkg) => pkg.stockCountCached > 0 && pkg.stockCountCached <= 3,
        ).length;
        const emptyCount = pkgs.filter((pkg) => pkg.stockCountCached <= 0).length;
        return { product, packages: pkgs, totalStock, lowCount, emptyCount };
      })
      .filter((entry) => {
        if (typeTab !== 'ALL' && entry.product.productType !== typeTab) {
          return false;
        }
        if (stockLevelFilter === 'IN_STOCK' && entry.totalStock <= 0) {
          return false;
        }
        if (stockLevelFilter === 'LOW_OR_EMPTY' && entry.totalStock > 3 && entry.emptyCount === 0) {
          return false;
        }
        if (needle) {
          const matchesProduct =
            entry.product.name.toLowerCase().includes(needle) ||
            entry.product.slug.toLowerCase().includes(needle);
          const matchesPkg = entry.packages.some((pkg) =>
            pkg.name.toLowerCase().includes(needle),
          );
          if (!matchesProduct && !matchesPkg) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (b.totalStock !== a.totalStock) return b.totalStock - a.totalStock;
        return a.product.name.localeCompare(b.product.name);
      });
  }, [autoStockProducts, packagesByProductId, cardSearch, typeTab, stockLevelFilter]);

  const globalKpis = useMemo(() => {
    const totalAvailable = autoStockPackages.reduce(
      (sum, pkg) => sum + (pkg.stockCountCached ?? 0),
      0,
    );
    const lowPackages = autoStockPackages.filter(
      (pkg) => pkg.stockCountCached > 0 && pkg.stockCountCached <= 3,
    ).length;
    const emptyPackages = autoStockPackages.filter((pkg) => pkg.stockCountCached <= 0).length;
    return {
      totalProducts: autoStockProducts.length,
      totalAvailable,
      lowPackages,
      emptyPackages,
    };
  }, [autoStockProducts.length, autoStockPackages]);

  const selectedProduct = useMemo(
    () => autoStockProducts.find((p) => p.id === selectedProductId) ?? null,
    [autoStockProducts, selectedProductId],
  );

  const selectedProductPackages = useMemo(
    () => (selectedProductId ? (packagesByProductId.get(selectedProductId) ?? []) : []),
    [packagesByProductId, selectedProductId],
  );

  const selectedProductTotalStock = useMemo(
    () => selectedProductPackages.reduce((sum, pkg) => sum + (pkg.stockCountCached ?? 0), 0),
    [selectedProductPackages],
  );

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
    enabled: allowed && Boolean(selectedProductId),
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

  const deleteItemMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ deleted: true; id: string; stockCountCached: number }>(`/stock/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: (res) => {
      setActionError(null);
      setDeleteTarget(null);
      setBanner(`Deleted voucher from vault. Updated package stock: ${res.stockCountCached}.`);
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog', 'packages'] });
    },
    onError: (err) => {
      setDeleteTarget(null);
      setActionError(err instanceof ApiError ? err.message : 'Unable to delete stock item');
    },
  });

  if (!allowed) {
    return <AccessDenied requiredPermission={Permission.STOCK_UPLOAD} />;
  }

  const openUploadFor = (prodId?: string, pkgId?: string) => {
    setUploadPresetProductId(prodId ?? selectedProductId ?? autoStockProducts[0]?.id ?? '');
    setUploadPresetPackageId(pkgId ?? (prodId && prodId !== selectedProductId ? '' : selectedPackageId));
    setUploadModalOpen(true);
  };

  const openProductCard = (prodId: string, pkgId = '') => {
    setSelectedProductId(prodId);
    setSelectedPackageId(pkgId);
    setStatusFilter('');
    setOrderIdFilter('');
    setPage(1);
    setActionError(null);
  };

  const backToCards = () => {
    setSelectedProductId('');
    setSelectedPackageId('');
    setStatusFilter('');
    setOrderIdFilter('');
    setPage(1);
    setActionError(null);
  };

  const handleUploaded = (result: BulkUploadResult) => {
    setActionError(null);
    setBanner(
      `Inserted ${result.insertedCount} items (${result.skippedDuplicatesCount} duplicates skipped). Cached stock: ${result.stockCountCached}.`,
    );
    void queryClient.invalidateQueries({ queryKey: ['stock'] });
    void queryClient.invalidateQueries({ queryKey: ['catalog', 'packages'] });
  };

  const items = stockQuery.data?.items ?? [];
  const total = stockQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 20));
  const loadingCatalog = productsQuery.isLoading || packagesQuery.isLoading;

  return (
    <div className="space-y-5">
      {!selectedProduct ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold text-ink">Encrypted Stock Vault</h1>
              <p className="mt-1 text-sm text-muted">
                Select any stockable product card below to inspect or upload AES-256-GCM credentials.
              </p>
            </div>

            <Button
              disabled={autoStockProducts.length === 0}
              onClick={() => openUploadFor()}
            >
              <Plus className="h-4 w-4" />
              Upload Stock
            </Button>
          </div>

          {banner && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>{banner}</span>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="p-4">
              <div className="flex items-center justify-between text-xs text-muted">
                <span>Stockable Products</span>
                <Layers className="h-4 w-4 text-cyan-400" />
              </div>
              <p className="mt-2 font-mono text-xl font-semibold tabular-nums text-ink">
                {globalKpis.totalProducts}
              </p>
            </Card>
            <Card className="p-4">
              <div className="flex items-center justify-between text-xs text-muted">
                <span>Total Available Stock</span>
                <KeyRound className="h-4 w-4 text-emerald-400" />
              </div>
              <p className="mt-2 font-mono text-xl font-semibold tabular-nums text-emerald-400">
                {globalKpis.totalAvailable}
              </p>
            </Card>
            <Card className="p-4">
              <div className="flex items-center justify-between text-xs text-muted">
                <span>Low Stock Packages (1–3)</span>
                <AlertTriangle className="h-4 w-4 text-amber-400" />
              </div>
              <p className="mt-2 font-mono text-xl font-semibold tabular-nums text-amber-300">
                {globalKpis.lowPackages}
              </p>
            </Card>
            <Card className="p-4">
              <div className="flex items-center justify-between text-xs text-muted">
                <span>Out of Stock Packages</span>
                <PackageIcon className="h-4 w-4 text-rose-400" />
              </div>
              <p className="mt-2 font-mono text-xl font-semibold tabular-nums text-rose-400">
                {globalKpis.emptyPackages}
              </p>
            </Card>
          </div>

          <Card className="p-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="relative flex-1 lg:max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                <Input
                  aria-label="Search stockable products"
                  placeholder="Search product or package..."
                  className="pl-9"
                  value={cardSearch}
                  onChange={(e) => setCardSearch(e.target.value)}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    ['ALL', 'All'],
                    ['GIFT_CARD', 'Gift Cards'],
                    ['LOADED_ACCOUNT', 'Loaded Accounts'],
                    ['DIGITAL_STOCK', 'Vouchers / Keys'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTypeTab(key)}
                    className={cn(
                      'rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                      typeTab === key
                        ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                        : 'border-border bg-[#0B1120] text-muted hover:text-ink',
                    )}
                  >
                    {label}
                  </button>
                ))}

                <Select
                  aria-label="Filter by stock level"
                  value={stockLevelFilter}
                  onChange={(e) => setStockLevelFilter(e.target.value as StockLevelFilter)}
                  className="h-8 w-auto min-w-[140px] text-xs"
                >
                  <option value="ALL">All Stock Levels</option>
                  <option value="IN_STOCK">In Stock Only</option>
                  <option value="LOW_OR_EMPTY">Low / Out of Stock</option>
                </Select>
              </div>
            </div>
          </Card>

          {loadingCatalog ? (
            <Card className="p-8 text-center text-sm text-muted">
              Loading stockable products...
            </Card>
          ) : productCards.length === 0 ? (
            <Card className="flex flex-col items-center justify-center gap-2 p-10 text-center">
              <KeyRound className="h-6 w-6 text-slate-500" />
              <p className="text-sm font-medium text-ink">No matching stockable products</p>
              <p className="text-xs text-muted">
                Try clearing your search or category filter.
              </p>
            </Card>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {productCards.map(({ product, packages, totalStock }) => {
                const typeMeta = productTypeBadge(product.productType);
                const previewPackages = packages.slice(0, 4);
                const remainingCount = Math.max(0, packages.length - previewPackages.length);

                return (
                  <div
                    key={product.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => openProductCard(product.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openProductCard(product.id);
                      }
                    }}
                    className="group flex flex-col justify-between rounded-2xl border border-border bg-surface p-4 text-left transition-all hover:border-emerald-500/45 hover:bg-surfaceElevated/60 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-lg leading-none">
                              {product.fallbackEmoji || '📦'}
                            </span>
                            <h2 className="truncate text-sm font-semibold text-ink group-hover:text-emerald-300">
                              {product.name}
                            </h2>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <Badge variant={typeMeta.variant}>{typeMeta.label}</Badge>
                            <span className="text-[11px] text-muted">
                              {packages.length} {packages.length === 1 ? 'package' : 'packages'}
                            </span>
                          </div>
                        </div>

                        <div
                          className={cn(
                            'shrink-0 rounded-xl border px-2.5 py-1 text-right',
                            stockCountTone(totalStock),
                          )}
                        >
                          <p className="font-mono text-sm font-bold leading-tight tabular-nums">
                            {totalStock}
                          </p>
                          <p className="text-[10px] uppercase tracking-wider opacity-80">in stock</p>
                        </div>
                      </div>

                      {previewPackages.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {previewPackages.map((pkg) => (
                            <button
                              key={pkg.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openProductCard(product.id, pkg.id);
                              }}
                              className={cn(
                                'inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition-colors hover:brightness-110',
                                pkg.stockCountCached > 0
                                  ? 'border-border bg-[#0B1120] text-slate-200'
                                  : 'border-border/60 bg-[#0B1120]/60 text-muted',
                              )}
                            >
                              <span className="max-w-[140px] truncate">{pkg.name}</span>
                              <span
                                className={cn(
                                  'font-mono font-semibold tabular-nums',
                                  pkg.stockCountCached <= 0
                                    ? 'text-rose-400'
                                    : pkg.stockCountCached <= 3
                                      ? 'text-amber-300'
                                      : 'text-emerald-400',
                                )}
                              >
                                {pkg.stockCountCached}
                              </span>
                            </button>
                          ))}
                          {remainingCount > 0 && (
                            <span className="inline-flex items-center rounded-lg border border-border/50 bg-[#0B1120]/50 px-2 py-1 text-[11px] text-muted">
                              +{remainingCount} more
                            </span>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs italic text-muted">No packages configured yet.</p>
                      )}
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-border/70 pt-3">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation();
                          openUploadFor(product.id, '');
                        }}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Upload
                      </Button>

                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 group-hover:translate-x-0.5 transition-transform">
                        View Stock List
                        <ChevronRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" size="sm" onClick={backToCards}>
                <ArrowLeft className="h-4 w-4" />
                All Products
              </Button>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-lg leading-none">
                    {selectedProduct.fallbackEmoji || '📦'}
                  </span>
                  <h1 className="text-xl font-semibold text-ink">{selectedProduct.name}</h1>
                  <Badge variant={productTypeBadge(selectedProduct.productType).variant}>
                    {productTypeBadge(selectedProduct.productType).label}
                  </Badge>
                  <span
                    className={cn(
                      'rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums',
                      stockCountTone(selectedProductTotalStock),
                    )}
                  >
                    {selectedProductTotalStock} available
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-muted">
                  Inspect, reveal, invalidate, or upload encrypted stock items for this product.
                </p>
              </div>
            </div>

            <Button onClick={() => openUploadFor(selectedProduct.id, selectedPackageId)}>
              <Plus className="h-4 w-4" />
              Upload Stock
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

          <Card className="space-y-3 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedPackageId('');
                  setPage(1);
                }}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                  selectedPackageId === ''
                    ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                    : 'border-border bg-[#0B1120] text-muted hover:text-ink',
                )}
              >
                <span>All Packages</span>
                <span className="font-mono font-semibold tabular-nums">
                  ({selectedProductTotalStock})
                </span>
              </button>

              {selectedProductPackages.map((pkg) => {
                const active = selectedPackageId === pkg.id;
                return (
                  <button
                    key={pkg.id}
                    type="button"
                    onClick={() => {
                      setSelectedPackageId(pkg.id);
                      setPage(1);
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                      active
                        ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                        : 'border-border bg-[#0B1120] text-slate-300 hover:border-slate-600 hover:text-ink',
                    )}
                  >
                    <span>{pkg.name}</span>
                    <span
                      className={cn(
                        'font-mono font-semibold tabular-nums',
                        pkg.stockCountCached <= 0
                          ? 'text-rose-400'
                          : pkg.stockCountCached <= 3
                            ? 'text-amber-300'
                            : 'text-emerald-400',
                      )}
                    >
                      {pkg.stockCountCached}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="grid gap-3 border-t border-border/70 pt-3 sm:grid-cols-2 lg:grid-cols-3">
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
                  placeholder="Filter by 24-char Order ID..."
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
              <div className="flex flex-col items-center justify-center gap-3 p-10 text-center">
                <KeyRound className="h-6 w-6 text-slate-500" />
                <p className="text-sm font-medium text-ink">No stock items found</p>
                <p className="text-xs text-muted">
                  Upload encrypted credentials or keys for this product to make it available for
                  instant auto-delivery.
                </p>
                <Button
                  size="sm"
                  onClick={() => openUploadFor(selectedProduct.id, selectedPackageId)}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Upload Stock Now
                </Button>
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
                              <span className="shrink-0 leading-none">
                                {pkg.fallbackEmoji || '📦'}
                              </span>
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
                            {(item.status === StockItemStatus.AVAILABLE ||
                              item.status === StockItemStatus.INVALID) && (
                              <Button
                                variant="danger"
                                size="sm"
                                disabled={deleteItemMutation.isPending}
                                onClick={() => setDeleteTarget(item)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete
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
        </>
      )}

      <BulkUploadModal
        open={uploadModalOpen}
        onOpenChange={setUploadModalOpen}
        products={autoStockProducts}
        initialProductId={uploadPresetProductId}
        initialPackageId={uploadPresetPackageId}
        onUploaded={handleUploaded}
      />

      <SecretRevealDialog
        open={Boolean(revealItem)}
        onOpenChange={(open) => {
          if (!open) setRevealItem(null);
        }}
        item={revealItem}
      />

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Delete Stock Voucher"
        description="This permanently removes the encrypted credential from the stock vault and updates cached package stock."
      >
        <div className="space-y-4">
          {deleteTarget && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-3.5 text-xs text-rose-200">
              <p className="font-semibold">Confirm permanent deletion</p>
              <p className="mt-1 font-mono text-rose-300">{deleteTarget.maskedPreview}</p>
              <p className="mt-1 text-[11px] text-rose-300/80">
                Status: {deleteTarget.status} · Only unallocated AVAILABLE or INVALID items can be
                deleted.
              </p>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              disabled={deleteItemMutation.isPending}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={!deleteTarget || deleteItemMutation.isPending}
              onClick={() => {
                if (deleteTarget) deleteItemMutation.mutate(deleteTarget.id);
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {deleteItemMutation.isPending ? 'Deleting...' : 'Delete Voucher'}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

export default function StockPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-muted">Loading stock vault...</div>}>
      <StockPageContent />
    </Suspense>
  );
}
