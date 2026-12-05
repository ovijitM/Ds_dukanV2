'use client';

import {
  CreatePackageDto,
  createPackageSchema,
  FulfillmentMode,
  UpdatePackageDto,
  updatePackageSchema,
} from '@dsdukan/shared';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';
import { EmojiPreview } from './emoji-preview';
import { TelegramEmojiPicker } from './telegram-emoji-picker';

export interface PackageView {
  id: string;
  productId: string;
  name: string;
  customEmojiId: string | null;
  fallbackEmoji: string;
  price: string;
  costPrice: string;
  apiPackageCode: string | null;
  regionLabel: string | null;
  stockCountCached: number;
  minQuantity: number;
  maxQuantity: number;
  isActive: boolean;
  sortOrder: number;
}

interface PackageModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  productId: string;
  fulfillmentMode: FulfillmentMode;
  editing: PackageView | null;
  onSaved: () => void;
}

export function PackageModal({
  open,
  onOpenChange,
  productId,
  fulfillmentMode,
  editing,
  onSaved,
}: PackageModalProps) {
  const isSingleQtyOnly = fulfillmentMode !== FulfillmentMode.AUTO_STOCK;

  const [name, setName] = useState('');
  const [customEmojiId, setCustomEmojiId] = useState('');
  const [fallbackEmoji, setFallbackEmoji] = useState('💎');
  const [price, setPrice] = useState('');
  const [costPrice, setCostPrice] = useState('');
  const [regionLabel, setRegionLabel] = useState('');
  const [apiPackageCode, setApiPackageCode] = useState('');
  const [minQuantity, setMinQuantity] = useState(1);
  const [maxQuantity, setMaxQuantity] = useState(1);
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setError(null);
    if (editing) {
      setName(editing.name);
      setCustomEmojiId(editing.customEmojiId ?? '');
      setFallbackEmoji(editing.fallbackEmoji);
      setPrice(editing.price);
      setCostPrice(editing.costPrice);
      setRegionLabel(editing.regionLabel ?? '');
      setApiPackageCode(editing.apiPackageCode ?? '');
      setMinQuantity(editing.minQuantity);
      setMaxQuantity(isSingleQtyOnly ? 1 : editing.maxQuantity);
      setIsActive(editing.isActive);
    } else {
      setName('');
      setCustomEmojiId('');
      setFallbackEmoji('💎');
      setPrice('');
      setCostPrice('');
      setRegionLabel('');
      setApiPackageCode('');
      setMinQuantity(1);
      setMaxQuantity(isSingleQtyOnly ? 1 : 10);
      setIsActive(true);
    }
  }, [editing, isSingleQtyOnly, open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const payload = {
      ...(editing ? {} : { productId }),
      name,
      customEmojiId: customEmojiId.trim() || null,
      fallbackEmoji,
      price: price.trim(),
      costPrice: costPrice.trim(),
      regionLabel: regionLabel.trim() || null,
      apiPackageCode: apiPackageCode.trim() || null,
      minQuantity: Number(minQuantity) || 1,
      maxQuantity: isSingleQtyOnly ? 1 : Number(maxQuantity) || 1,
      isActive,
    };

    const parsed = (editing ? updatePackageSchema : createPackageSchema).safeParse(payload);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(issue ? `${issue.path.join('.')}: ${issue.message}` : 'Invalid package input');
      return;
    }

    setBusy(true);
    try {
      if (editing) {
        await apiFetch<PackageView>(`/catalog/packages/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(parsed.data as UpdatePackageDto),
        });
      } else {
        await apiFetch<PackageView>('/catalog/packages', {
          method: 'POST',
          body: JSON.stringify(parsed.data as CreatePackageDto),
        });
      }
      onSaved();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save package');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? `Edit package: ${editing.name}` : 'Create package'}
      description={`Prices are stored in USDT at 0.0001 precision (${fulfillmentMode}).`}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="pkg-name" className="mb-1 block text-xs font-medium text-ink">
              Package name
            </label>
            <Input id="pkg-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>

          <div>
            <label htmlFor="pkg-emoji" className="mb-1 block text-xs font-medium text-ink">
              Fallback emoji
            </label>
            <Input
              id="pkg-emoji"
              value={fallbackEmoji}
              onChange={(e) => setFallbackEmoji(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="pkg-custom-emoji" className="mb-1 block text-xs font-medium text-ink">
              Telegram Custom Emoji ID (optional)
            </label>
            <Input
              id="pkg-custom-emoji"
              className="font-mono"
              placeholder="e.g. 5368324170671202888"
              value={customEmojiId}
              onChange={(e) => setCustomEmojiId(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="pkg-price" className="mb-1 block text-xs font-medium text-ink">
              Selling price (USDT)
            </label>
            <Input
              id="pkg-price"
              placeholder="e.g. 9.9500"
              className="font-mono tabular-nums"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="pkg-cost" className="mb-1 block text-xs font-medium text-ink">
              Cost price (USDT)
            </label>
            <Input
              id="pkg-cost"
              placeholder="e.g. 9.1000"
              className="font-mono tabular-nums"
              value={costPrice}
              onChange={(e) => setCostPrice(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="pkg-region" className="mb-1 block text-xs font-medium text-ink">
              Region label (optional)
            </label>
            <Input
              id="pkg-region"
              placeholder="e.g. US / BD / Global"
              value={regionLabel}
              onChange={(e) => setRegionLabel(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="pkg-code" className="mb-1 block text-xs font-medium text-ink">
              API package code (optional)
            </label>
            <Input
              id="pkg-code"
              className="font-mono"
              value={apiPackageCode}
              onChange={(e) => setApiPackageCode(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="pkg-min-qty" className="mb-1 block text-xs font-medium text-ink">
              Min quantity
            </label>
            <Input
              id="pkg-min-qty"
              type="number"
              min={1}
              disabled={isSingleQtyOnly}
              value={isSingleQtyOnly ? 1 : minQuantity}
              onChange={(e) => setMinQuantity(Number(e.target.value))}
            />
          </div>

          <div>
            <label htmlFor="pkg-max-qty" className="mb-1 block text-xs font-medium text-ink">
              Max quantity {isSingleQtyOnly ? '(locked to 1)' : ''}
            </label>
            <Input
              id="pkg-max-qty"
              type="number"
              min={1}
              max={100}
              disabled={isSingleQtyOnly}
              value={isSingleQtyOnly ? 1 : maxQuantity}
              onChange={(e) => setMaxQuantity(Number(e.target.value))}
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
          label={name || 'Package'}
        />

        <div className="flex items-center justify-between rounded-xl border border-border bg-[#0B1120] px-3 py-2.5">
          <span className="text-xs font-medium text-ink">Package active</span>
          <Switch aria-label="Package active" checked={isActive} onCheckedChange={setIsActive} />
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving...' : editing ? 'Save changes' : 'Create package'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
