'use client';

import {
  CreateProductDto,
  createProductSchema,
  FulfillmentMode,
  InputSchemaFieldDto,
  ProductType,
  UpdateProductDto,
  updateProductSchema,
} from '@dsdukan/shared';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api-client';
import { CategoryView, FulfillmentGroupOption } from './category-modal';
import { EmojiPreview } from './emoji-preview';
import { InputSchemaBuilder } from './input-schema-builder';
import { TelegramEmojiPicker } from './telegram-emoji-picker';

export interface ProductView {
  id: string;
  categoryId: string;
  name: string;
  slug: string;
  customEmojiId: string | null;
  fallbackEmoji: string;
  description: string;
  productType: ProductType;
  fulfillmentMode: FulfillmentMode;
  fulfillmentGroupId: string | null;
  apiProviderConfig: {
    providerKey: string;
    externalProductId: string;
    region?: string;
    supportsNicknameCheck: boolean;
  } | null;
  inputSchema: InputSchemaFieldDto[];
  referralCommissionEnabled: boolean;
  autoRefundOnApiReject: boolean;
  isActive: boolean;
  sortOrder: number;
}

interface ProductModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: CategoryView[];
  fulfillmentGroups?: FulfillmentGroupOption[];
  defaultCategoryId?: string;
  editing: ProductView | null;
  onSaved: () => void;
}

function toSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function ProductModal({
  open,
  onOpenChange,
  categories,
  fulfillmentGroups = [],
  defaultCategoryId,
  editing,
  onSaved,
}: ProductModalProps) {
  const [categoryId, setCategoryId] = useState('');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [customEmojiId, setCustomEmojiId] = useState('');
  const [fallbackEmoji, setFallbackEmoji] = useState('🎯');
  const [description, setDescription] = useState('');
  const [productType, setProductType] = useState<ProductType>(ProductType.MANUAL_DIRECT);
  const [fulfillmentMode, setFulfillmentMode] = useState<FulfillmentMode>(
    FulfillmentMode.MANUAL_GROUP,
  );
  const [fulfillmentGroupId, setFulfillmentGroupId] = useState('');
  const [providerKey, setProviderKey] = useState('pubg_mock');
  const [externalProductId, setExternalProductId] = useState('');
  const [supportsNicknameCheck, setSupportsNicknameCheck] = useState(false);
  const [referralCommissionEnabled, setReferralCommissionEnabled] = useState(true);
  const [autoRefundOnApiReject, setAutoRefundOnApiReject] = useState(true);
  const [isActive, setIsActive] = useState(true);
  const [inputSchema, setInputSchema] = useState<InputSchemaFieldDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setError(null);
    if (editing) {
      setCategoryId(editing.categoryId);
      setName(editing.name);
      setSlug(editing.slug);
      setCustomEmojiId(editing.customEmojiId ?? '');
      setFallbackEmoji(editing.fallbackEmoji);
      setDescription(editing.description);
      setProductType(editing.productType);
      setFulfillmentMode(editing.fulfillmentMode);
      setFulfillmentGroupId(editing.fulfillmentGroupId ?? '');
      setProviderKey(editing.apiProviderConfig?.providerKey ?? 'pubg_mock');
      setExternalProductId(editing.apiProviderConfig?.externalProductId ?? '');
      setSupportsNicknameCheck(editing.apiProviderConfig?.supportsNicknameCheck ?? false);
      setReferralCommissionEnabled(editing.referralCommissionEnabled);
      setAutoRefundOnApiReject(editing.autoRefundOnApiReject);
      setIsActive(editing.isActive);
      setInputSchema(editing.inputSchema ?? []);
    } else {
      setCategoryId(defaultCategoryId || categories[0]?.id || '');
      setName('');
      setSlug('');
      setCustomEmojiId('');
      setFallbackEmoji('🎯');
      setDescription('');
      setProductType(ProductType.MANUAL_DIRECT);
      setFulfillmentMode(FulfillmentMode.MANUAL_GROUP);
      setFulfillmentGroupId('');
      setProviderKey('pubg_mock');
      setExternalProductId('');
      setSupportsNicknameCheck(false);
      setReferralCommissionEnabled(true);
      setAutoRefundOnApiReject(true);
      setIsActive(true);
      setInputSchema([]);
    }
  }, [editing, defaultCategoryId, categories, open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanedInputs = inputSchema.map((f, idx) => ({
      ...f,
      validationRegex: f.validationRegex?.trim() || undefined,
      placeholder: f.placeholder?.trim() || undefined,
      stepOrder: idx + 1,
    }));

    const payload = {
      categoryId,
      name,
      slug,
      customEmojiId: customEmojiId.trim() || null,
      fallbackEmoji,
      description,
      productType,
      fulfillmentMode,
      fulfillmentGroupId: fulfillmentMode === FulfillmentMode.MANUAL_GROUP ? fulfillmentGroupId || null : null,
      apiProviderConfig:
        fulfillmentMode === FulfillmentMode.AUTO_API && externalProductId.trim()
          ? {
              providerKey: providerKey.trim() || 'pubg_mock',
              externalProductId: externalProductId.trim(),
              supportsNicknameCheck,
            }
          : null,
      inputSchema: cleanedInputs,
      referralCommissionEnabled,
      autoRefundOnApiReject,
      isActive,
    };

    const parsed = (editing ? updateProductSchema : createProductSchema).safeParse(payload);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(issue ? `${issue.path.join('.')}: ${issue.message}` : 'Invalid product fields');
      return;
    }

    setBusy(true);
    try {
      if (editing) {
        await apiFetch<ProductView>(`/catalog/products/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(parsed.data as UpdateProductDto),
        });
      } else {
        await apiFetch<ProductView>('/catalog/products', {
          method: 'POST',
          body: JSON.stringify(parsed.data as CreateProductDto),
        });
      }
      onSaved();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save product');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? `Edit product: ${editing.name}` : 'Create product'}
      className="max-w-3xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="prod-cat" className="mb-1 block text-xs font-medium text-ink">
              Category
            </label>
            <Select
              id="prod-cat"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              {categories.map((c) => {
                const parent = c.parentId ? categories.find((p) => p.id === c.parentId) : null;
                return (
                  <option key={c.id} value={c.id}>
                    {parent ? `${parent.name} › ${c.fallbackEmoji} ${c.name}` : `${c.fallbackEmoji} ${c.name}`}
                  </option>
                );
              })}
            </Select>
          </div>

          <div>
            <label htmlFor="prod-name" className="mb-1 block text-xs font-medium text-ink">
              Product name
            </label>
            <Input
              id="prod-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!editing) setSlug(toSlug(e.target.value));
              }}
            />
          </div>

          {fulfillmentMode === FulfillmentMode.MANUAL_GROUP && <div className="sm:col-span-2">
            <label htmlFor="prod-fulfillment-group" className="mb-1 block text-xs font-medium text-ink">Manual fulfillment group</label>
            <Select id="prod-fulfillment-group" value={fulfillmentGroupId} onChange={(e) => setFulfillmentGroupId(e.target.value)}>
              <option value="">Use category default</option>
              {fulfillmentGroups.map((group) => <option key={group.id} value={group.id}>{group.name}{group.isActive ? '' : ' (inactive)'}</option>)}
            </Select>
          </div>}

          <div>
            <label htmlFor="prod-slug" className="mb-1 block text-xs font-medium text-ink">
              Slug
            </label>
            <Input
              id="prod-slug"
              className="font-mono"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="prod-type" className="mb-1 block text-xs font-medium text-ink">
                Product type
              </label>
              <Select
                id="prod-type"
                value={productType}
                onChange={(e) => setProductType(e.target.value as ProductType)}
              >
                {Object.values(ProductType).map((pt) => (
                  <option key={pt} value={pt}>
                    {pt}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="prod-mode" className="mb-1 block text-xs font-medium text-ink">
                Fulfillment mode
              </label>
              <Select
                id="prod-mode"
                value={fulfillmentMode}
                onChange={(e) => setFulfillmentMode(e.target.value as FulfillmentMode)}
              >
                {Object.values(FulfillmentMode).map((fm) => (
                  <option key={fm} value={fm}>
                    {fm}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div>
            <label htmlFor="prod-fallback" className="mb-1 block text-xs font-medium text-ink">
              Fallback emoji
            </label>
            <Input
              id="prod-fallback"
              value={fallbackEmoji}
              onChange={(e) => setFallbackEmoji(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="prod-custom-emoji" className="mb-1 block text-xs font-medium text-ink">
              Custom Emoji ID
            </label>
            <Input
              id="prod-custom-emoji"
              className="font-mono"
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
          label={name || 'Product'}
        />

        <div>
          <label htmlFor="prod-desc" className="mb-1 block text-xs font-medium text-ink">
            Description
          </label>
          <Textarea
            id="prod-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        {fulfillmentMode === FulfillmentMode.AUTO_API && (
          <div className="grid gap-3 rounded-xl border border-sky-500/25 bg-sky-950/20 p-3 sm:grid-cols-3">
            <div>
              <label htmlFor="api-key" className="mb-1 block text-xs font-medium text-ink">
                API Provider Key
              </label>
              <Input
                id="api-key"
                className="font-mono text-xs"
                value={providerKey}
                onChange={(e) => setProviderKey(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="api-ext" className="mb-1 block text-xs font-medium text-ink">
                External Product ID
              </label>
              <Input
                id="api-ext"
                className="font-mono text-xs"
                value={externalProductId}
                onChange={(e) => setExternalProductId(e.target.value)}
              />
            </div>
            <label className="flex items-center gap-2 self-end pb-2 text-xs text-ink">
              <Switch
                aria-label="Supports nickname pre-check"
                checked={supportsNicknameCheck}
                onCheckedChange={setSupportsNicknameCheck}
              />
              Nickname check
            </label>
          </div>
        )}

        <InputSchemaBuilder fields={inputSchema} onChange={setInputSchema} />

        <div className="flex flex-wrap gap-6 rounded-xl border border-border bg-[#0B1120] px-3 py-2.5">
          <label className="flex items-center gap-2 text-xs text-ink">
            <Switch
              aria-label="1% referral commission"
              checked={referralCommissionEnabled}
              onCheckedChange={setReferralCommissionEnabled}
            />
            1% referral commission
          </label>
          <label className="flex items-center gap-2 text-xs text-ink">
            <Switch
              aria-label="Auto-refund on API reject"
              checked={autoRefundOnApiReject}
              onCheckedChange={setAutoRefundOnApiReject}
            />
            Auto-refund on API reject
          </label>
          <label className="flex items-center gap-2 text-xs text-ink">
            <Switch
              aria-label="Product active"
              checked={isActive}
              onCheckedChange={setIsActive}
            />
            Active
          </label>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving...' : editing ? 'Save changes' : 'Create product'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
