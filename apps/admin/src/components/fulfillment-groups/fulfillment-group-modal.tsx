'use client';

import {
  CreateFulfillmentGroupDto,
  createFulfillmentGroupSchema,
  FulfillmentMode,
  UpdateFulfillmentGroupDto,
  updateFulfillmentGroupSchema,
} from '@dsdukan/shared';
import { ChevronRight, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import {
  CategoryOption,
  FulfillmentGroupView,
  OrderBotSafeView,
  ProductOption,
} from './types';

interface FulfillmentGroupModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bots: OrderBotSafeView[];
  categories: CategoryOption[];
  products: ProductOption[];
  editing: FulfillmentGroupView | null;
  onSaved: (message: string) => void;
}

export function FulfillmentGroupModal({
  open,
  onOpenChange,
  bots,
  categories,
  products,
  editing,
  onSaved,
}: FulfillmentGroupModalProps) {
  const [name, setName] = useState('');
  const [orderBotId, setOrderBotId] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [messageThreadId, setMessageThreadId] = useState('');
  const [assignedCategoryIds, setAssignedCategoryIds] = useState<string[]>([]);
  const [assignedProductIds, setAssignedProductIds] = useState<string[]>([]);
  const [isActive, setIsActive] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRootId, setSelectedRootId] = useState<string | null>(null);
  const [selectedSubId, setSelectedSubId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const categoryById = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );

  // Only MANUAL_GROUP products route to Telegram Fulfillment Groups (exclude AUTO_STOCK & AUTO_API)
  const manualProducts = useMemo(
    () =>
      products.filter(
        (prod) => prod.isActive !== false && prod.fulfillmentMode === FulfillmentMode.MANUAL_GROUP,
      ),
    [products],
  );

  const eligibleCategories = useMemo(() => {
    if (products.length === 0) return categories;
    const allowedIds = new Set<string>(assignedCategoryIds);
    for (const prod of manualProducts) {
      allowedIds.add(prod.categoryId);
      const cat = categoryById.get(prod.categoryId);
      if (cat?.parentId) allowedIds.add(cat.parentId);
    }
    for (const catId of assignedCategoryIds) {
      const cat = categoryById.get(catId);
      if (cat?.parentId) allowedIds.add(cat.parentId);
    }
    return categories.filter((c) => allowedIds.has(c.id));
  }, [assignedCategoryIds, categories, categoryById, manualProducts, products.length]);

  const rootCategories = useMemo(
    () => eligibleCategories.filter((c) => !c.parentId),
    [eligibleCategories],
  );

  const subCategoriesByRoot = useMemo(() => {
    const map = new Map<string, CategoryOption[]>();
    for (const cat of eligibleCategories) {
      if (!cat.parentId) continue;
      const list = map.get(cat.parentId) ?? [];
      list.push(cat);
      map.set(cat.parentId, list);
    }
    return map;
  }, [eligibleCategories]);

  const productsByCategory = useMemo(() => {
    const map = new Map<string, ProductOption[]>();
    for (const prod of manualProducts) {
      const list = map.get(prod.categoryId) ?? [];
      list.push(prod);
      map.set(prod.categoryId, list);
    }
    return map;
  }, [manualProducts]);

  useEffect(() => {
    setError(null);
    setSearchQuery('');
    if (editing) {
      setName(editing.name);
      setOrderBotId(editing.orderBotId ?? '');
      setTelegramChatId(editing.telegramChatId.startsWith('pending:') ? '' : editing.telegramChatId);
      setMessageThreadId(editing.messageThreadId !== null ? String(editing.messageThreadId) : '');
      setAssignedCategoryIds(editing.assignedCategoryIds ?? []);
      setAssignedProductIds(editing.assignedProductIds ?? []);
      setIsActive(editing.isActive);
    } else {
      setName('');
      setOrderBotId(bots[0]?.id ?? '');
      setTelegramChatId('');
      setMessageThreadId('');
      setAssignedCategoryIds([]);
      setAssignedProductIds([]);
      setIsActive(true);
    }
  }, [editing, open, bots]);

  useEffect(() => {
    if (!open) return;
    const firstRoot = rootCategories[0]?.id ?? null;
    setSelectedRootId((prev) => (prev && rootCategories.some((r) => r.id === prev) ? prev : firstRoot));
  }, [open, rootCategories]);

  const activeSubCategories = useMemo(() => {
    if (!selectedRootId) return [];
    const children = subCategoriesByRoot.get(selectedRootId) ?? [];
    if (children.length > 0) return children;
    const root = categoryById.get(selectedRootId);
    return root ? [root] : [];
  }, [selectedRootId, subCategoriesByRoot, categoryById]);

  useEffect(() => {
    if (activeSubCategories.length === 0) {
      setSelectedSubId(null);
      return;
    }
    setSelectedSubId((prev) =>
      prev && activeSubCategories.some((c) => c.id === prev) ? prev : activeSubCategories[0]!.id,
    );
  }, [activeSubCategories]);

  const activeVariants = useMemo(
    () => (selectedSubId ? productsByCategory.get(selectedSubId) ?? [] : []),
    [selectedSubId, productsByCategory],
  );

  const countSelectedInRoot = (rootId: string): number => {
    const subs = subCategoriesByRoot.get(rootId) ?? [];
    const catIds = new Set([rootId, ...subs.map((s) => s.id)]);
    let total = 0;
    for (const id of assignedCategoryIds) {
      if (catIds.has(id)) total += 1;
    }
    for (const pid of assignedProductIds) {
      const prod = productById.get(pid);
      if (prod && catIds.has(prod.categoryId)) total += 1;
    }
    return total;
  };

  const countSelectedInSub = (subId: string): number => {
    let total = assignedCategoryIds.includes(subId) ? 1 : 0;
    for (const pid of assignedProductIds) {
      if (productById.get(pid)?.categoryId === subId) total += 1;
    }
    return total;
  };

  const toggleCategory = (catId: string) => {
    setAssignedCategoryIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId],
    );
  };

  const toggleProduct = (prodId: string) => {
    setAssignedProductIds((prev) =>
      prev.includes(prodId) ? prev.filter((id) => id !== prodId) : [...prev, prodId],
    );
  };

  const formatCategoryPath = (cat: CategoryOption): string => {
    const parent = cat.parentId ? categoryById.get(cat.parentId) : null;
    return parent ? `${parent.name} → ${cat.name}` : cat.name;
  };

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const filteredCategories = useMemo(() => {
    if (!trimmedQuery) return [];
    return eligibleCategories.filter((cat) => {
      const parent = cat.parentId ? categoryById.get(cat.parentId) : null;
      return (
        cat.name.toLowerCase().includes(trimmedQuery) ||
        (parent ? parent.name.toLowerCase().includes(trimmedQuery) : false)
      );
    });
  }, [eligibleCategories, categoryById, trimmedQuery]);

  const filteredProducts = useMemo(() => {
    if (!trimmedQuery) return [];
    return manualProducts.filter((prod) => {
      const cat = categoryById.get(prod.categoryId);
      const parent = cat?.parentId ? categoryById.get(cat.parentId) : null;
      return (
        prod.name.toLowerCase().includes(trimmedQuery) ||
        (cat ? cat.name.toLowerCase().includes(trimmedQuery) : false) ||
        (parent ? parent.name.toLowerCase().includes(trimmedQuery) : false)
      );
    });
  }, [manualProducts, categoryById, trimmedQuery]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedThread = messageThreadId.trim() ? Number(messageThreadId.trim()) : null;
    const payload = {
      name: name.trim(),
      orderBotId,
      telegramChatId: telegramChatId.trim(),
      messageThreadId: parsedThread,
      assignedCategoryIds,
      assignedProductIds,
      isActive,
    };

    const parsed = (editing ? updateFulfillmentGroupSchema : createFulfillmentGroupSchema).safeParse(
      payload,
    );
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(
        issue ? `${issue.path.join('.') || 'field'}: ${issue.message}` : 'Invalid group settings',
      );
      return;
    }

    setBusy(true);
    try {
      if (editing) {
        await apiFetch<FulfillmentGroupView>(`/fulfillment-groups/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(parsed.data as UpdateFulfillmentGroupDto),
        });
        onSaved(`Fulfillment Group "${payload.name}" updated.`);
      } else {
        await apiFetch<FulfillmentGroupView>('/fulfillment-groups', {
          method: 'POST',
          body: JSON.stringify(parsed.data as CreateFulfillmentGroupDto),
        });
        onSaved(`Fulfillment Group "${payload.name}" created.`);
      }
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save fulfillment group');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? `Edit Fulfillment Group: ${editing.name}` : 'Add Fulfillment Group'}
      description="Bind a Telegram staff group or forum topic to an Order Bot and assign categories or specific variants."
      className="max-w-3xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="fg-name" className="mb-1 block text-xs font-medium text-ink">
              Group name
            </label>
            <Input
              id="fg-name"
              placeholder="e.g. PUBG Manual Desk"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="fg-bot" className="mb-1 block text-xs font-medium text-ink">
              Assigned Order Bot
            </label>
            <Select
              id="fg-bot"
              value={orderBotId}
              onChange={(e) => setOrderBotId(e.target.value)}
              required
            >
              <option value="">Select Order Bot</option>
              {bots.map((bot) => (
                <option key={bot.id} value={bot.id}>
                  {bot.name} (@{bot.botUsername}) · {bot.status}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label htmlFor="fg-chat" className="mb-1 block text-xs font-medium text-ink">
              Telegram group chat ID
            </label>
            <Input
              id="fg-chat"
              className="font-mono"
              placeholder="-1001234567890"
              value={telegramChatId}
              onChange={(e) => setTelegramChatId(e.target.value)}
              required
            />
          </div>

          <div>
            <label htmlFor="fg-thread" className="mb-1 block text-xs font-medium text-ink">
              Forum topic ID (optional)
            </label>
            <Input
              id="fg-thread"
              className="font-mono"
              inputMode="numeric"
              placeholder="Leave blank for general chat"
              value={messageThreadId}
              onChange={(e) => setMessageThreadId(e.target.value)}
            />
          </div>
        </div>

        {categories.length > 0 && (
          <div className="space-y-3 rounded-xl border border-border bg-[#0B1120] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-ink">
                  Order routing ({assignedCategoryIds.length} categor
                  {assignedCategoryIds.length === 1 ? 'y' : 'ies'}, {assignedProductIds.length}{' '}
                  variant{assignedProductIds.length === 1 ? '' : 's'})
                </p>
                <p className="text-[11px] text-muted">
                  Check a Sub-Category to route all its games, or check specific Variants (e.g. PUBG CN / Card / WOW).
                </p>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search category or variant..."
                  aria-label="Search routing targets"
                  className="h-8 w-full rounded-lg border border-border bg-surface pl-8 pr-7 text-xs text-ink placeholder:text-slate-500 focus:border-emerald-500/60 focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear routing search"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-ink"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            {trimmedQuery ? (
              <div className="grid max-h-60 gap-3 overflow-y-auto sm:grid-cols-2">
                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Categories ({filteredCategories.length})
                  </p>
                  {filteredCategories.length === 0 ? (
                    <p className="text-xs text-muted">No matching categories</p>
                  ) : (
                    filteredCategories.map((cat) => {
                      const checked = assignedCategoryIds.includes(cat.id);
                      return (
                        <label
                          key={cat.id}
                          className={cn(
                            'flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors',
                            checked
                              ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200'
                              : 'border-border/70 bg-surfaceElevated/60 text-ink hover:border-slate-600',
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleCategory(cat.id)}
                            className="h-3.5 w-3.5 rounded border-border bg-[#0B1120] accent-emerald-500"
                          />
                          <span className="truncate">{formatCategoryPath(cat)}</span>
                        </label>
                      );
                    })
                  )}
                </div>

                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Variants ({filteredProducts.length})
                  </p>
                  {filteredProducts.length === 0 ? (
                    <p className="text-xs text-muted">No matching variants</p>
                  ) : (
                    filteredProducts.map((prod) => {
                      const checked = assignedProductIds.includes(prod.id);
                      const parentCat = categoryById.get(prod.categoryId);
                      return (
                        <label
                          key={prod.id}
                          className={cn(
                            'flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors',
                            checked
                              ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200'
                              : 'border-border/70 bg-surfaceElevated/60 text-ink hover:border-slate-600',
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleProduct(prod.id)}
                              className="h-3.5 w-3.5 shrink-0 rounded border-border bg-[#0B1120] accent-emerald-500"
                            />
                            <div className="min-w-0">
                              <p className="truncate font-medium">{prod.name}</p>
                              {parentCat && (
                                <p className="truncate text-[10px] text-muted">{parentCat.name}</p>
                              )}
                            </div>
                          </div>
                          <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] text-slate-300">
                            {prod.fulfillmentMode}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
              <div className="grid gap-2 sm:grid-cols-3">
                {/* Column 1: Root Categories */}
                <div className="flex flex-col overflow-hidden rounded-lg border border-border/80 bg-surface">
                  <div className="border-b border-border/70 px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    1. Category ({rootCategories.length})
                  </div>
                  <div className="max-h-52 space-y-1 overflow-y-auto p-1.5">
                    {rootCategories.map((root) => {
                      const active = selectedRootId === root.id;
                      const count = countSelectedInRoot(root.id);
                      return (
                        <button
                          key={root.id}
                          type="button"
                          onClick={() => setSelectedRootId(root.id)}
                          className={cn(
                            'flex w-full items-center justify-between gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                            active
                              ? 'bg-emerald-500/15 font-medium text-emerald-300'
                              : 'text-slate-200 hover:bg-surfaceElevated',
                          )}
                        >
                          <span className="truncate">{root.name}</span>
                          <span className="flex shrink-0 items-center gap-1">
                            {count > 0 && (
                              <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                                {count}
                              </span>
                            )}
                            <ChevronRight className="h-3 w-3 text-slate-500" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Column 2: Sub-Categories */}
                <div className="flex flex-col overflow-hidden rounded-lg border border-border/80 bg-surface">
                  <div className="border-b border-border/70 px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    2. Sub-Category ({activeSubCategories.length})
                  </div>
                  <div className="max-h-52 space-y-1 overflow-y-auto p-1.5">
                    {activeSubCategories.length === 0 ? (
                      <p className="p-2 text-xs text-muted">Select a category</p>
                    ) : (
                      activeSubCategories.map((sub) => {
                        const checked = assignedCategoryIds.includes(sub.id);
                        const active = selectedSubId === sub.id;
                        const subCount = countSelectedInSub(sub.id);
                        return (
                          <div
                            key={sub.id}
                            className={cn(
                              'flex items-center justify-between gap-1.5 rounded-md px-2 py-1.5 text-xs transition-colors',
                              active
                                ? 'bg-surfaceElevated text-ink ring-1 ring-emerald-500/40'
                                : 'text-slate-200 hover:bg-surfaceElevated/70',
                            )}
                          >
                            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleCategory(sub.id)}
                                aria-label={`Assign category ${sub.name}`}
                                className="h-3.5 w-3.5 shrink-0 rounded border-border bg-[#0B1120] accent-emerald-500"
                              />
                              <button
                                type="button"
                                onClick={() => setSelectedSubId(sub.id)}
                                className="min-w-0 flex-1 truncate text-left"
                              >
                                {sub.name}
                              </button>
                            </label>
                            <button
                              type="button"
                              aria-label={`View variants for ${sub.name}`}
                              onClick={() => setSelectedSubId(sub.id)}
                              className="flex shrink-0 items-center gap-1 text-slate-400 hover:text-ink"
                            >
                              {subCount > 0 && (
                                <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                                  {subCount}
                                </span>
                              )}
                              <ChevronRight className="h-3 w-3" />
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Column 3: Variants / Products */}
                <div className="flex flex-col overflow-hidden rounded-lg border border-border/80 bg-surface">
                  <div className="border-b border-border/70 px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    3. Variants ({activeVariants.length})
                  </div>
                  <div className="max-h-52 space-y-1 overflow-y-auto p-1.5">
                    {activeVariants.length === 0 ? (
                      <p className="p-2 text-xs text-muted">No variants in this sub-category</p>
                    ) : (
                      activeVariants.map((prod) => {
                        const checked = assignedProductIds.includes(prod.id);
                        return (
                          <label
                            key={prod.id}
                            className={cn(
                              'flex cursor-pointer items-center justify-between gap-1.5 rounded-md px-2 py-1.5 text-xs transition-colors',
                              checked
                                ? 'bg-emerald-500/15 text-emerald-200'
                                : 'text-slate-200 hover:bg-surfaceElevated',
                            )}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleProduct(prod.id)}
                                aria-label={`Assign variant ${prod.name}`}
                                className="h-3.5 w-3.5 shrink-0 rounded border-border bg-[#0B1120] accent-emerald-500"
                              />
                              <span className="truncate">{prod.name}</span>
                            </span>
                            <span className="shrink-0 rounded bg-slate-800 px-1 py-0.5 font-mono text-[9px] text-slate-400">
                              {prod.fulfillmentMode === 'MANUAL_GROUP' ? 'GROUP' : prod.fulfillmentMode}
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            )}

            {(assignedCategoryIds.length > 0 || assignedProductIds.length > 0) && (
              <div className="flex flex-wrap gap-1.5 border-t border-border/60 pt-2.5">
                {assignedCategoryIds.map((catId) => {
                  const cat = categoryById.get(catId);
                  return (
                    <span
                      key={`cat-${catId}`}
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-300"
                    >
                      <span className="text-[10px] uppercase text-emerald-400/80">Cat:</span>
                      <span>{cat ? formatCategoryPath(cat) : catId}</span>
                      <button
                        type="button"
                        aria-label={`Remove category ${cat?.name ?? catId}`}
                        onClick={() => toggleCategory(catId)}
                        className="rounded-full p-0.5 hover:bg-emerald-500/20"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  );
                })}
                {assignedProductIds.map((prodId) => {
                  const prod = productById.get(prodId);
                  return (
                    <span
                      key={`prod-${prodId}`}
                      className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[11px] text-sky-300"
                    >
                      <span className="text-[10px] uppercase text-sky-400/80">Variant:</span>
                      <span>{prod ? prod.name : prodId}</span>
                      <button
                        type="button"
                        aria-label={`Remove variant ${prod?.name ?? prodId}`}
                        onClick={() => toggleProduct(prodId)}
                        className="rounded-full p-0.5 hover:bg-sky-500/20"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between rounded-xl border border-border bg-[#0B1120] px-3 py-2.5">
          <span className="text-xs font-medium text-ink">Group active for order routing</span>
          <Switch aria-label="Group active" checked={isActive} onCheckedChange={setIsActive} />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !orderBotId}>
            {busy ? 'Saving...' : editing ? 'Save changes' : 'Add Fulfillment Group'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
