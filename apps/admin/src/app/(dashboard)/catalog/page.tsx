'use client';

import { Permission } from '@dsdukan/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { GripVertical, Pencil, Plus, Sprout, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { CategoryModal, CategoryView, FulfillmentGroupOption } from '@/components/catalog/category-modal';
import { PackageModal, PackageView } from '@/components/catalog/package-modal';
import { ProductModal, ProductView } from '@/components/catalog/product-modal';
import { AccessDenied } from '@/components/ui/access-denied';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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

export default function CatalogPage() {
  const { can } = usePermissions();
  const canRead = can(Permission.DASHBOARD_VIEW);
  const canManage = can(Permission.CATALOG_MANAGE);
  const queryClient = useQueryClient();

  const [selectedRootId, setSelectedRootId] = useState<string | null>(null);
  const [selectedSubCatId, setSelectedSubCatId] = useState<string | null>(null);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [catModalOpen, setCatModalOpen] = useState(false);
  const [catModalParentId, setCatModalParentId] = useState<string | null>(null);
  const [editingCategory, setEditingCategory] = useState<CategoryView | null>(null);

  const [prodModalOpen, setProdModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductView | null>(null);

  const [pkgModalOpen, setPkgModalOpen] = useState(false);
  const [editingPackage, setEditingPackage] = useState<PackageView | null>(null);
  const [draggingPackageId, setDraggingPackageId] = useState<string | null>(null);
  const [dragOverPackageId, setDragOverPackageId] = useState<string | null>(null);

  const categoriesQuery = useQuery({
    queryKey: ['catalog', 'categories'],
    enabled: canRead,
    queryFn: () => apiFetch<{ items: CategoryView[] }>('/catalog/categories'),
  });

  const fulfillmentGroupsQuery = useQuery({
    queryKey: ['fulfillment-groups'],
    enabled: canManage,
    queryFn: () => apiFetch<{ items: FulfillmentGroupOption[] }>('/fulfillment-groups'),
  });

  const productsQuery = useQuery({
    queryKey: ['catalog', 'products'],
    enabled: canRead,
    queryFn: () => apiFetch<{ items: ProductView[] }>('/catalog/products'),
  });

  const packagesQuery = useQuery({
    queryKey: ['catalog', 'packages', selectedProductId],
    enabled: canRead && Boolean(selectedProductId),
    queryFn: () => apiFetch<{ items: PackageView[] }>(`/catalog/packages?productId=${selectedProductId}`),
  });

  const seedMutation = useMutation({
    mutationFn: () => apiFetch('/catalog/seed', { method: 'POST' }),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : 'Seed failed'),
  });

  const deleteCategoryMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/catalog/categories/${id}`, { method: 'DELETE' }),
    onSuccess: (_data, id) => {
      setActionError(null);
      if (selectedRootId === id) {
        setSelectedRootId(null);
        setSelectedSubCatId(null);
        setSelectedProductId(null);
      } else if (selectedSubCatId === id) {
        setSelectedSubCatId(null);
        setSelectedProductId(null);
      }
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : 'Delete failed'),
  });

  const deleteProductMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/catalog/products/${id}`, { method: 'DELETE' }),
    onSuccess: (_data, id) => {
      setActionError(null);
      if (selectedProductId === id) setSelectedProductId(null);
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : 'Delete failed'),
  });

  const deletePackageMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/catalog/packages/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['catalog', 'packages'] });
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : 'Delete failed'),
  });

  const reorderPackagesMutation = useMutation({
    mutationFn: ({
      productId,
      orderedPackageIds,
    }: {
      productId: string;
      orderedPackageIds: string[];
    }) =>
      apiFetch<{ items: PackageView[] }>('/catalog/packages/reorder', {
        method: 'PATCH',
        body: JSON.stringify({ productId, orderedPackageIds }),
      }),
    onMutate: async ({ productId, orderedPackageIds }) => {
      setActionError(null);
      const key = ['catalog', 'packages', productId];
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<{ items: PackageView[] }>(key);
      if (previous) {
        const byId = new Map(previous.items.map((item) => [item.id, item]));
        const nextItems = orderedPackageIds
          .map((id, idx) => {
            const item = byId.get(id);
            return item ? { ...item, sortOrder: idx + 1 } : null;
          })
          .filter((item): item is PackageView => item !== null);
        queryClient.setQueryData(key, { items: nextItems });
      }
      return { previous, key };
    },
    onSuccess: (data, variables) => {
      queryClient.setQueryData(['catalog', 'packages', variables.productId], data);
    },
    onError: (err, _variables, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(ctx.key, ctx.previous);
      }
      setActionError(err instanceof ApiError ? err.message : 'Unable to save package order');
    },
  });

  const handleDropPackage = (targetPackageId: string) => {
    if (
      !canManage ||
      !selectedProductId ||
      !draggingPackageId ||
      draggingPackageId === targetPackageId
    ) {
      setDraggingPackageId(null);
      setDragOverPackageId(null);
      return;
    }

    const currentItems = packagesQuery.data?.items ?? [];
    const fromIndex = currentItems.findIndex((p) => p.id === draggingPackageId);
    const toIndex = currentItems.findIndex((p) => p.id === targetPackageId);
    setDraggingPackageId(null);
    setDragOverPackageId(null);

    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;

    const reordered = [...currentItems];
    const [moved] = reordered.splice(fromIndex, 1);
    if (!moved) return;
    reordered.splice(toIndex, 0, moved);

    reorderPackagesMutation.mutate({
      productId: selectedProductId,
      orderedPackageIds: reordered.map((p) => p.id),
    });
  };

  const categories = useMemo(() => categoriesQuery.data?.items ?? [], [categoriesQuery.data]);
  const products = useMemo(() => productsQuery.data?.items ?? [], [productsQuery.data]);

  const rootCategories = useMemo(
    () => categories.filter((c) => !c.parentId).sort((a, b) => a.sortOrder - b.sortOrder),
    [categories],
  );

  // Auto-select first root category on initial load for immediate 4-step navigation
  useEffect(() => {
    if (!selectedRootId && rootCategories.length > 0) {
      setSelectedRootId(rootCategories[0].id);
    }
  }, [selectedRootId, rootCategories]);

  const selectedRoot = useMemo(
    () => rootCategories.find((c) => c.id === selectedRootId) ?? null,
    [rootCategories, selectedRootId],
  );

  const subCategories = useMemo(() => {
    if (!selectedRootId) return [];
    return categories
      .filter((c) => c.parentId === selectedRootId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, [categories, selectedRootId]);

  const selectedSubCat = useMemo(
    () => subCategories.find((c) => c.id === selectedSubCatId) ?? null,
    [subCategories, selectedSubCatId],
  );

  // Auto-select first sub-category when switching to a root that has sub-categories
  useEffect(() => {
    if (subCategories.length > 0 && !subCategories.some((c) => c.id === selectedSubCatId)) {
      setSelectedSubCatId(subCategories[0].id);
      setSelectedProductId(null);
    } else if (subCategories.length === 0 && selectedSubCatId !== null) {
      setSelectedSubCatId(null);
      setSelectedProductId(null);
    }
  }, [subCategories, selectedSubCatId]);

  const activeVariantCategoryId = subCategories.length > 0 ? selectedSubCatId : selectedRootId;

  const filteredProducts = useMemo(() => {
    if (!activeVariantCategoryId) return [];
    return products
      .filter((p) => p.categoryId === activeVariantCategoryId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, [products, activeVariantCategoryId]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) ?? null,
    [products, selectedProductId],
  );

  const subCountByRoot = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of categories) {
      if (c.parentId) map.set(c.parentId, (map.get(c.parentId) ?? 0) + 1);
    }
    return map;
  }, [categories]);

  const productCountByCat = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of products) {
      map.set(p.categoryId, (map.get(p.categoryId) ?? 0) + 1);
    }
    return map;
  }, [products]);

  if (!canRead) {
    return <AccessDenied requiredPermission={Permission.DASHBOARD_VIEW} />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Product catalog</h1>
          <p className="mt-1 text-sm text-muted">
            4-step catalog hierarchy: Discover → Games / Sub-Categories → Variants → USDT
            Packages.
          </p>
        </div>

        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={seedMutation.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    'Seed the full catalog, including vouchers? Missing items are added with default prices, and packages not in the list may be turned off. Existing prices and stock are not changed.',
                  )
                ) {
                  seedMutation.mutate();
                }
              }}
            >
              <Sprout className="h-4 w-4" />
              {seedMutation.isPending ? 'Seeding...' : 'Seed catalog'}
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setEditingCategory(null);
                setCatModalParentId(null);
                setCatModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              New category
            </Button>
            <Button
              onClick={() => {
                setEditingProduct(null);
                setProdModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              New variant
            </Button>
          </div>
        )}
      </div>

      {actionError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-4 py-2.5 text-xs text-rose-300">
          {actionError}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-12">
        {/* Step 1: Discover (Root Categories) */}
        <Card className="xl:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between gap-2 px-3.5 py-3">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-slate-300">
              1. Discover ({rootCategories.length})
            </CardTitle>
            {canManage && (
              <button
                type="button"
                aria-label="Add root category"
                onClick={() => {
                  setEditingCategory(null);
                  setCatModalParentId(null);
                  setCatModalOpen(true);
                }}
                className="rounded-lg p-1 text-muted hover:bg-slate-800 hover:text-emerald-400"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            )}
          </CardHeader>
          <CardContent className="space-y-1 p-2">
            {rootCategories.map((cat) => {
              const childCount = subCountByRoot.get(cat.id) ?? 0;
              const directCount = productCountByCat.get(cat.id) ?? 0;
              const badgeCount = childCount > 0 ? childCount : directCount;
              return (
                <div
                  key={cat.id}
                  className={cn(
                    'flex items-center justify-between gap-1 rounded-xl border px-2 py-2 text-xs transition-colors',
                    selectedRootId === cat.id
                      ? 'border-emerald-500/35 bg-emerald-500/10 font-medium text-emerald-400'
                      : 'border-transparent text-slate-300 hover:bg-slate-800/60 hover:text-ink',
                  )}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    onClick={() => {
                      setSelectedRootId(cat.id);
                      setSelectedSubCatId(null);
                      setSelectedProductId(null);
                    }}
                  >
                    <span className="shrink-0 leading-none">{cat.fallbackEmoji || '📦'}</span>
                    <span className="truncate">{cat.name}</span>
                  </button>
                  <span className="shrink-0 text-[10px] text-muted">{badgeCount}</span>
                  {canManage && (
                    <div className="flex shrink-0 items-center">
                      <button
                        type="button"
                        aria-label={`Edit ${cat.name}`}
                        onClick={() => {
                          setEditingCategory(cat);
                          setCatModalParentId(null);
                          setCatModalOpen(true);
                        }}
                        className="rounded p-1 text-muted hover:bg-slate-800 hover:text-ink"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${cat.name}`}
                        onClick={() => deleteCategoryMutation.mutate(cat.id)}
                        className="rounded p-1 text-muted hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>

        {/* Step 2: Sub-Categories / Games */}
        <Card className="xl:col-span-3">
          <CardHeader className="flex flex-row items-center justify-between gap-2 px-3.5 py-3">
            <CardTitle className="truncate text-xs font-semibold uppercase tracking-wide text-slate-300">
              2. {selectedRoot ? `${selectedRoot.name} (${subCategories.length})` : 'Games / Sub-Categories'}
            </CardTitle>
            {canManage && selectedRoot && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[11px]"
                onClick={() => {
                  setEditingCategory(null);
                  setCatModalParentId(selectedRoot.id);
                  setCatModalOpen(true);
                }}
              >
                <Plus className="h-3 w-3" />
                Add
              </Button>
            )}
          </CardHeader>
          <CardContent className="space-y-1 p-2">
            {!selectedRoot ? (
              <p className="p-3 text-xs text-muted">
                Select a root section in Step 1 to view its games or sub-categories.
              </p>
            ) : subCategories.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-[#0B1120]/60 p-4 text-center">
                <p className="text-xs text-slate-300">
                  Direct section — products sit directly under <strong>{selectedRoot.name}</strong>.
                </p>
                <p className="mt-1 text-[11px] text-muted">
                  Add a sub-category if you want a 4-step flow here too.
                </p>
              </div>
            ) : (
              subCategories.map((sub) => {
                const variantCount = productCountByCat.get(sub.id) ?? 0;
                return (
                  <div
                    key={sub.id}
                    className={cn(
                      'flex items-center justify-between gap-1 rounded-xl border px-2.5 py-2 text-xs transition-colors',
                      selectedSubCatId === sub.id
                        ? 'border-emerald-500/35 bg-emerald-500/10 font-medium text-emerald-400'
                        : 'border-transparent text-slate-300 hover:bg-slate-800/60 hover:text-ink',
                    )}
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      onClick={() => {
                        setSelectedSubCatId(sub.id);
                        setSelectedProductId(null);
                      }}
                    >
                      <span className="shrink-0 leading-none">{sub.fallbackEmoji || '📦'}</span>
                      <span className="truncate">{sub.name}</span>
                    </button>
                    <span className="shrink-0 text-[10px] text-muted">{variantCount}</span>
                    {canManage && (
                      <div className="flex shrink-0 items-center">
                        <button
                          type="button"
                          aria-label={`Edit ${sub.name}`}
                          onClick={() => {
                            setEditingCategory(sub);
                            setCatModalParentId(sub.parentId);
                            setCatModalOpen(true);
                          }}
                          className="rounded p-1 text-muted hover:bg-slate-800 hover:text-ink"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${sub.name}`}
                          onClick={() => deleteCategoryMutation.mutate(sub.id)}
                          className="rounded p-1 text-muted hover:bg-rose-500/15 hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Step 3: Variants */}
        <Card className="xl:col-span-3">
          <CardHeader className="flex flex-row items-center justify-between gap-2 px-3.5 py-3">
            <CardTitle className="truncate text-xs font-semibold uppercase tracking-wide text-slate-300">
              3. Variants ({filteredProducts.length})
            </CardTitle>
            {canManage && activeVariantCategoryId && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[11px]"
                onClick={() => {
                  setEditingProduct(null);
                  setProdModalOpen(true);
                }}
              >
                <Plus className="h-3 w-3" />
                Add
              </Button>
            )}
          </CardHeader>
          <CardContent className="space-y-2 p-2.5">
            {!activeVariantCategoryId ? (
              <p className="p-3 text-xs text-muted">
                Select a game or section on the left to view its variants.
              </p>
            ) : filteredProducts.length === 0 ? (
              <p className="p-3 text-xs text-muted">
                No variants under{' '}
                <strong>{selectedSubCat?.name ?? selectedRoot?.name ?? 'this section'}</strong> yet.
              </p>
            ) : (
              filteredProducts.map((prod) => (
                <div
                  key={prod.id}
                  className={cn(
                    'rounded-xl border p-2.5 transition-colors',
                    selectedProductId === prod.id
                      ? 'border-emerald-500/40 bg-emerald-500/10'
                      : 'border-border bg-[#0B1120] hover:bg-slate-800/60',
                  )}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => setSelectedProductId(prod.id)}
                    >
                      <p className="flex items-center gap-1.5 text-xs font-medium text-ink">
                        <span className="shrink-0 leading-none">{prod.fallbackEmoji || '📦'}</span>
                        <span className="truncate">{prod.name}</span>
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        <Badge variant="info" className="px-1.5 py-0 text-[10px]">
                          {prod.fulfillmentMode}
                        </Badge>
                        {prod.inputSchema.length > 0 && (
                          <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                            {prod.inputSchema.length} step{prod.inputSchema.length === 1 ? '' : 's'}
                          </Badge>
                        )}
                      </div>
                    </button>
                    {canManage && (
                      <div className="flex shrink-0 gap-0.5">
                        <button
                          type="button"
                          aria-label={`Edit ${prod.name}`}
                          onClick={() => {
                            setEditingProduct(prod);
                            setProdModalOpen(true);
                          }}
                          className="rounded-lg p-1 text-muted hover:bg-slate-800 hover:text-ink"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${prod.name}`}
                          onClick={() => deleteProductMutation.mutate(prod.id)}
                          className="rounded-lg p-1 text-muted hover:bg-rose-500/15 hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Step 4: Packages */}
        <Card className="xl:col-span-4">
          <CardHeader className="flex flex-row items-center justify-between gap-2 px-3.5 py-3">
            <CardTitle className="truncate text-xs font-semibold uppercase tracking-wide text-slate-300">
              4. {selectedProduct ? `Packages — ${selectedProduct.name}` : 'Packages'}
            </CardTitle>
            {canManage && selectedProduct && (
              <Button
                size="sm"
                className="h-7 px-2.5 text-[11px]"
                onClick={() => {
                  setEditingPackage(null);
                  setPkgModalOpen(true);
                }}
              >
                <Plus className="h-3 w-3" />
                Add package
              </Button>
            )}
          </CardHeader>
          <CardContent className="p-0">
            {!selectedProduct ? (
              <p className="p-5 text-xs text-muted">
                Choose a variant in Step 3 to view or configure its USDT packages.
              </p>
            ) : packagesQuery.isLoading ? (
              <p className="p-5 text-xs text-muted">Loading packages...</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    {canManage && <TableHead className="w-8 px-2" aria-label="Reorder" />}
                    <TableHead>Package</TableHead>
                    <TableHead>Price</TableHead>
                    <TableHead>Cost</TableHead>
                    <TableHead>Qty</TableHead>
                    {canManage && <TableHead>Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(packagesQuery.data?.items ?? []).map((pkg) => {
                    const isDragging = draggingPackageId === pkg.id;
                    const isDragOver = dragOverPackageId === pkg.id && draggingPackageId !== pkg.id;
                    return (
                      <TableRow
                        key={pkg.id}
                        draggable={canManage}
                        onDragStart={(e) => {
                          if (!canManage) return;
                          setDraggingPackageId(pkg.id);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', pkg.id);
                        }}
                        onDragOver={(e) => {
                          if (!canManage || !draggingPackageId) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverPackageId !== pkg.id) {
                            setDragOverPackageId(pkg.id);
                          }
                        }}
                        onDragLeave={() => {
                          if (dragOverPackageId === pkg.id) {
                            setDragOverPackageId(null);
                          }
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          handleDropPackage(pkg.id);
                        }}
                        onDragEnd={() => {
                          setDraggingPackageId(null);
                          setDragOverPackageId(null);
                        }}
                        className={cn(
                          canManage && 'cursor-grab active:cursor-grabbing',
                          isDragging && 'opacity-45',
                          isDragOver && 'border-t-2 border-cyan-400 bg-cyan-500/10',
                        )}
                      >
                        {canManage && (
                          <TableCell className="w-8 px-2 text-muted">
                            <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
                          </TableCell>
                        )}
                        <TableCell>
                          <p className="flex items-center gap-1.5 text-xs font-medium text-ink">
                            <span className="shrink-0 leading-none">{pkg.fallbackEmoji || '📦'}</span>
                            <span>{pkg.name}</span>
                          </p>
                          {pkg.regionLabel && (
                            <span className="text-[11px] text-muted">{pkg.regionLabel}</span>
                          )}
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums text-emerald-400">
                          {pkg.price}
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums text-muted">
                          {pkg.costPrice}
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums">
                          {pkg.minQuantity}–{pkg.maxQuantity}
                        </TableCell>
                        {canManage && (
                          <TableCell>
                            <div className="flex gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setEditingPackage(pkg);
                                  setPkgModalOpen(true);
                                }}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => deletePackageMutation.mutate(pkg.id)}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                              </Button>
                            </div>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <CategoryModal
        open={catModalOpen}
        onOpenChange={setCatModalOpen}
        categories={categories}
        fulfillmentGroups={fulfillmentGroupsQuery.data?.items ?? []}
        defaultParentId={catModalParentId}
        editing={editingCategory}
        onSaved={() => void queryClient.invalidateQueries({ queryKey: ['catalog'] })}
      />

      <ProductModal
        open={prodModalOpen}
        onOpenChange={setProdModalOpen}
        categories={categories}
        fulfillmentGroups={fulfillmentGroupsQuery.data?.items ?? []}
        defaultCategoryId={activeVariantCategoryId ?? undefined}
        editing={editingProduct}
        onSaved={() => void queryClient.invalidateQueries({ queryKey: ['catalog'] })}
      />

      {selectedProduct && (
        <PackageModal
          open={pkgModalOpen}
          onOpenChange={setPkgModalOpen}
          productId={selectedProduct.id}
          fulfillmentMode={selectedProduct.fulfillmentMode}
          editing={editingPackage}
          onSaved={() => void queryClient.invalidateQueries({ queryKey: ['catalog', 'packages'] })}
        />
      )}
    </div>
  );
}
