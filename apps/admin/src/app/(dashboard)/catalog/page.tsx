'use client';

import { Permission } from '@dsdukan/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Sprout, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CategoryModal, CategoryView, FulfillmentGroupOption } from '@/components/catalog/category-modal';
import { CustomEmojiBadge } from '@/components/catalog/custom-emoji-badge';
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

  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<CategoryView | null>(null);

  const [prodModalOpen, setProdModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductView | null>(null);

  const [pkgModalOpen, setPkgModalOpen] = useState(false);
  const [editingPackage, setEditingPackage] = useState<PackageView | null>(null);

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
      if (selectedCategoryId === id) setSelectedCategoryId(null);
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

  const categories = useMemo(() => categoriesQuery.data?.items ?? [], [categoriesQuery.data]);
  const orderedCategories = useMemo(() => {
    const roots = categories.filter((c) => !c.parentId).sort((a, b) => a.sortOrder - b.sortOrder);
    const childrenByParent = new Map<string, CategoryView[]>();
    for (const c of categories) {
      if (!c.parentId) continue;
      const list = childrenByParent.get(c.parentId) ?? [];
      list.push(c);
      childrenByParent.set(c.parentId, list);
    }
    const result: CategoryView[] = [];
    const visited = new Set<string>();
    for (const root of roots) {
      result.push(root);
      visited.add(root.id);
      const children = (childrenByParent.get(root.id) ?? []).sort((a, b) => a.sortOrder - b.sortOrder);
      for (const child of children) {
        result.push(child);
        visited.add(child.id);
      }
    }
    for (const c of categories) {
      if (!visited.has(c.id)) result.push(c);
    }
    return result;
  }, [categories]);
  const products = useMemo(() => productsQuery.data?.items ?? [], [productsQuery.data]);

  const filteredProducts = useMemo(() => {
    if (!selectedCategoryId) return products;
    const matchingCategoryIds = new Set<string>([selectedCategoryId]);
    for (const c of categories) {
      if (c.parentId === selectedCategoryId) {
        matchingCategoryIds.add(c.id);
      }
    }
    return products.filter((p) => matchingCategoryIds.has(p.categoryId));
  }, [products, categories, selectedCategoryId]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) ?? null,
    [products, selectedProductId],
  );

  if (!canRead) {
    return <AccessDenied requiredPermission={Permission.DASHBOARD_VIEW} />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Product catalog</h1>
          <p className="mt-1 text-sm text-muted">
            Configure categories, custom Telegram emojis, dynamic FSM input schemas, and USDT
            packages.
          </p>
        </div>

        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={seedMutation.isPending}
              onClick={() => seedMutation.mutate()}
            >
              <Sprout className="h-4 w-4" />
              {seedMutation.isPending ? 'Seeding...' : 'Seed default taxonomy'}
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setEditingCategory(null);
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
              New product
            </Button>
          </div>
        )}
      </div>

      {actionError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-4 py-2.5 text-xs text-rose-300">
          {actionError}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-3">
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-sm">Categories ({categories.length})</CardTitle>
            {selectedCategoryId && (
              <button
                type="button"
                className="text-xs text-emerald-400 hover:underline"
                onClick={() => setSelectedCategoryId(null)}
              >
                Show all
              </button>
            )}
          </CardHeader>
          <CardContent className="space-y-1 p-2">
            {orderedCategories.map((cat) => (
              <div
                key={cat.id}
                className={cn(
                  'flex items-center justify-between rounded-xl border px-2.5 py-2 text-xs transition-colors',
                  cat.parentId && 'ml-3.5 border-l-slate-700/80',
                  selectedCategoryId === cat.id
                    ? 'border-emerald-500/35 bg-emerald-500/10 font-medium text-emerald-400'
                    : 'border-transparent text-slate-300 hover:bg-slate-800/60 hover:text-ink',
                )}
              >
                <button
                  type="button"
                  className="flex flex-1 items-center gap-2 text-left"
                  onClick={() => setSelectedCategoryId(cat.id)}
                >
                  <CustomEmojiBadge
                    customEmojiId={cat.customEmojiId}
                    fallbackEmoji={cat.fallbackEmoji}
                    size="sm"
                  />
                  <span className="truncate">{cat.parentId ? `↳ ${cat.name}` : cat.name}</span>
                </button>
                {canManage && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Edit ${cat.name}`}
                      onClick={() => {
                        setEditingCategory(cat);
                        setCatModalOpen(true);
                      }}
                      className="rounded-lg p-1 text-muted hover:bg-slate-800 hover:text-ink"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${cat.name}`}
                      onClick={() => deleteCategoryMutation.mutate(cat.id)}
                      className="rounded-lg p-1 text-muted hover:bg-rose-500/15 hover:text-rose-400"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="lg:col-span-4">
          <CardHeader>
            <CardTitle className="text-sm">Products / Methods ({filteredProducts.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 p-3">
            {filteredProducts.map((prod) => (
              <div
                key={prod.id}
                className={cn(
                  'rounded-xl border p-3 transition-colors',
                  selectedProductId === prod.id
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-border bg-[#0B1120] hover:bg-slate-800/60',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    className="flex-1 text-left"
                    onClick={() => setSelectedProductId(prod.id)}
                  >
                    <p className="flex items-center gap-1.5 text-sm font-medium text-ink">
                      <CustomEmojiBadge
                        customEmojiId={prod.customEmojiId}
                        fallbackEmoji={prod.fallbackEmoji}
                        size="sm"
                      />
                      <span>{prod.name}</span>
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <Badge variant="info">{prod.fulfillmentMode}</Badge>
                      <Badge variant="default">{prod.productType}</Badge>
                      {prod.inputSchema.length > 0 && (
                        <Badge variant="warning">{prod.inputSchema.length} steps</Badge>
                      )}
                    </div>
                  </button>
                  {canManage && (
                    <div className="flex gap-1">
                      <button
                        type="button"
                        aria-label={`Edit ${prod.name}`}
                        onClick={() => {
                          setEditingProduct(prod);
                          setProdModalOpen(true);
                        }}
                        className="rounded-lg p-1 text-muted hover:bg-slate-800 hover:text-ink"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${prod.name}`}
                        onClick={() => deleteProductMutation.mutate(prod.id)}
                        className="rounded-lg p-1 text-muted hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-sm">
              {selectedProduct ? `Packages — ${selectedProduct.name}` : 'Select a product'}
            </CardTitle>
            {canManage && selectedProduct && (
              <Button
                size="sm"
                onClick={() => {
                  setEditingPackage(null);
                  setPkgModalOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Add package
              </Button>
            )}
          </CardHeader>
          <CardContent className="p-0">
            {!selectedProduct ? (
              <p className="p-5 text-xs text-muted">
                Choose a product from the center column to view or configure its USDT packages.
              </p>
            ) : packagesQuery.isLoading ? (
              <p className="p-5 text-xs text-muted">Loading packages...</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Package</TableHead>
                    <TableHead>Price (USDT)</TableHead>
                    <TableHead>Cost (USDT)</TableHead>
                    <TableHead>Qty</TableHead>
                    {canManage && <TableHead>Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(packagesQuery.data?.items ?? []).map((pkg) => (
                    <TableRow key={pkg.id}>
                      <TableCell>
                        <p className="flex items-center gap-1.5 text-xs font-medium text-ink">
                          <CustomEmojiBadge
                            customEmojiId={pkg.customEmojiId}
                            fallbackEmoji={pkg.fallbackEmoji}
                            size="sm"
                          />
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
                  ))}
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
        editing={editingCategory}
        onSaved={() => void queryClient.invalidateQueries({ queryKey: ['catalog'] })}
      />

      <ProductModal
        open={prodModalOpen}
        onOpenChange={setProdModalOpen}
        categories={categories}
        fulfillmentGroups={fulfillmentGroupsQuery.data?.items ?? []}
        defaultCategoryId={selectedCategoryId ?? undefined}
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
