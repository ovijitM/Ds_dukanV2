'use client';

import {
  CreateCategoryDto,
  createCategorySchema,
  UpdateCategoryDto,
  updateCategorySchema,
} from '@dsdukan/shared';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';
import { EmojiPreview } from './emoji-preview';
import { TelegramEmojiPicker } from './telegram-emoji-picker';

export interface CategoryView {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  customEmojiId: string | null;
  fallbackEmoji: string;
  sortOrder: number;
  defaultFulfillmentGroupId: string | null;
  isActive: boolean;
}

export interface FulfillmentGroupOption { id: string; name: string; isActive: boolean; }

interface CategoryModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: CategoryView[];
  fulfillmentGroups?: FulfillmentGroupOption[];
  defaultParentId?: string | null;
  editing: CategoryView | null;
  onSaved: () => void;
}

function toSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function CategoryModal({
  open,
  onOpenChange,
  categories,
  fulfillmentGroups = [],
  defaultParentId,
  editing,
  onSaved,
}: CategoryModalProps) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [parentId, setParentId] = useState('');
  const [customEmojiId, setCustomEmojiId] = useState('');
  const [fallbackEmoji, setFallbackEmoji] = useState('🎮');
  const [sortOrder, setSortOrder] = useState(0);
  const [isActive, setIsActive] = useState(true);
  const [defaultFulfillmentGroupId, setDefaultFulfillmentGroupId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setError(null);
    if (editing) {
      setName(editing.name);
      setSlug(editing.slug);
      setParentId(editing.parentId ?? '');
      setCustomEmojiId(editing.customEmojiId ?? '');
      setFallbackEmoji(editing.fallbackEmoji);
      setSortOrder(editing.sortOrder);
      setIsActive(editing.isActive);
      setDefaultFulfillmentGroupId(editing.defaultFulfillmentGroupId ?? '');
    } else {
      setName('');
      setSlug('');
      setParentId(defaultParentId ?? '');
      setCustomEmojiId('');
      setFallbackEmoji('🎮');
      setSortOrder(0);
      setIsActive(true);
      setDefaultFulfillmentGroupId('');
    }
  }, [editing, defaultParentId, open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const payload = {
      name,
      slug,
      parentId: parentId || null,
      customEmojiId: customEmojiId.trim() || null,
      fallbackEmoji,
      sortOrder: Number(sortOrder) || 0,
      isActive,
      defaultFulfillmentGroupId: defaultFulfillmentGroupId || null,
    };

    const parsed = (editing ? updateCategorySchema : createCategorySchema).safeParse(payload);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(issue ? `${issue.path.join('.')}: ${issue.message}` : 'Invalid category input');
      return;
    }

    setBusy(true);
    try {
      if (editing) {
        await apiFetch<CategoryView>(`/catalog/categories/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(parsed.data as UpdateCategoryDto),
        });
      } else {
        await apiFetch<CategoryView>('/catalog/categories', {
          method: 'POST',
          body: JSON.stringify(parsed.data as CreateCategoryDto),
        });
      }
      onSaved();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save category');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? `Edit category: ${editing.name}` : 'Create category'}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="cat-name" className="mb-1 block text-xs font-medium text-ink">
              Category name
            </label>
            <Input
              id="cat-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!editing) setSlug(toSlug(e.target.value));
              }}
            />
          </div>

          <div>
            <label htmlFor="cat-slug" className="mb-1 block text-xs font-medium text-ink">
              Slug (kebab-case)
            </label>
            <Input
              id="cat-slug"
              className="font-mono"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="cat-parent" className="mb-1 block text-xs font-medium text-ink">
              Parent category
            </label>
            <Select
              id="cat-parent"
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
            >
              <option value="">None (top-level)</option>
              {categories
                .filter((c) => c.id !== editing?.id)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fallbackEmoji} {c.name}
                  </option>
                ))}
            </Select>
          </div>

          <div>
            <label htmlFor="cat-sort" className="mb-1 block text-xs font-medium text-ink">
              Sort order
            </label>
            <Input
              id="cat-sort"
              type="number"
              value={sortOrder}
              onChange={(e) => setSortOrder(Number(e.target.value))}
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="cat-fulfillment-group" className="mb-1 block text-xs font-medium text-ink">Default manual fulfillment group</label>
            <Select id="cat-fulfillment-group" value={defaultFulfillmentGroupId} onChange={(e) => setDefaultFulfillmentGroupId(e.target.value)}>
              <option value="">No default group</option>
              {fulfillmentGroups.map((group) => <option key={group.id} value={group.id}>{group.name}{group.isActive ? '' : ' (inactive)'}</option>)}
            </Select>
          </div>

          <div>
            <label htmlFor="cat-fallback" className="mb-1 block text-xs font-medium text-ink">
              Fallback Unicode emoji
            </label>
            <Input
              id="cat-fallback"
              value={fallbackEmoji}
              onChange={(e) => setFallbackEmoji(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="cat-custom-emoji" className="mb-1 block text-xs font-medium text-ink">
              Telegram Custom Emoji ID (optional)
            </label>
            <Input
              id="cat-custom-emoji"
              className="font-mono"
              placeholder="e.g. 5368324170671202286"
              value={customEmojiId}
              onChange={(e) => setCustomEmojiId(e.target.value)}
            />
          </div>
        </div>

        <TelegramEmojiPicker
          selectedCustomEmojiId={customEmojiId}
          onSelect={(sel) => {
            setCustomEmojiId(sel.customEmojiId);
            setFallbackEmoji(sel.fallbackEmoji);
          }}
          onClear={() => setCustomEmojiId('')}
        />

        <EmojiPreview
          customEmojiId={customEmojiId}
          fallbackEmoji={fallbackEmoji}
          label={name || 'Category'}
        />

        <div className="flex items-center justify-between rounded-xl border border-border bg-[#0B1120] px-3 py-2.5">
          <span className="text-xs font-medium text-ink">Category active</span>
          <Switch aria-label="Category active" checked={isActive} onCheckedChange={setIsActive} />
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving...' : editing ? 'Save changes' : 'Create category'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
