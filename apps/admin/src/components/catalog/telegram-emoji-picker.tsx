'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError, apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { CustomEmojiBadge } from './custom-emoji-badge';

const LAST_PACK_STORAGE_KEY = 'dsdukan:last-emoji-pack';

export const CURATED_EMOJI_PACK_PRESETS = [
  { name: 'game_emoji_z1vert1k', label: 'Game Logos' },
  { name: 'AdaptiveGamesEmojiKtr', label: 'Adaptive Games' },
  { name: 'game_icons_Emoji', label: 'Game Icons' },
  { name: 'AppleEmojiFTS', label: 'Apple' },
  { name: 'PlayStationEmoji', label: 'PlayStation' },
  { name: 'pubgmemoji', label: 'PUBG Mobile' },
  { name: 'clash_of_clans_emoji', label: 'Clash of Clans' },
  { name: 'ClashRoyaleEmojiTop', label: 'Clash Royale' },
  { name: 'brawlstarschto', label: 'Brawl Stars' },
  { name: 'Steam_games_logos', label: 'Steam' },
  { name: 'BrandsEmoji', label: 'Brands' },
] as const;

export interface TelegramEmojiPackItemView {
  customEmojiId: string;
  fallbackEmoji: string;
  isAnimated: boolean;
  isVideo: boolean;
  format: 'static' | 'animated' | 'video';
  imageUrl: string;
}

export interface TelegramEmojiPackResponse {
  name: string;
  title: string;
  stickerType: string;
  emojis: TelegramEmojiPackItemView[];
}

interface TelegramEmojiPickerProps {
  selectedCustomEmojiId?: string | null;
  onSelect: (selection: { customEmojiId: string; fallbackEmoji: string }) => void;
  onClear?: () => void;
}

function readStoredPack(): string {
  if (typeof window === 'undefined' || typeof window.localStorage?.getItem !== 'function') {
    return '';
  }
  try {
    return window.localStorage.getItem(LAST_PACK_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function writeStoredPack(value: string): void {
  if (typeof window === 'undefined' || typeof window.localStorage?.setItem !== 'function') {
    return;
  }
  try {
    window.localStorage.setItem(LAST_PACK_STORAGE_KEY, value);
  } catch {
    // ignore storage quota / restricted mode errors
  }
}

export function TelegramEmojiPicker({
  selectedCustomEmojiId,
  onSelect,
  onClear,
}: TelegramEmojiPickerProps) {
  const [packInput, setPackInput] = useState('');
  const [pack, setPack] = useState<TelegramEmojiPackResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const saved = readStoredPack();
    if (saved) {
      setPackInput(saved);
    }
  }, []);

  const selectedId = selectedCustomEmojiId?.trim() ?? '';

  const handleLoadPack = async (overrideInput?: string) => {
    const trimmed = (overrideInput ?? packInput).trim();
    if (!trimmed) {
      setError('Enter a Telegram emoji pack link or short name.');
      return;
    }
    if (overrideInput !== undefined) {
      setPackInput(trimmed);
    }

    setError(null);
    setLoading(true);
    try {
      const result = await apiFetch<TelegramEmojiPackResponse>(
        `/catalog/emojis/pack?name=${encodeURIComponent(trimmed)}`,
      );
      setPack(result);
      writeStoredPack(trimmed);
    } catch (err) {
      setPack(null);
      setError(err instanceof ApiError ? err.message : 'Unable to load Telegram emoji pack');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-2.5 rounded-xl border border-border bg-[#0B1120] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-ink">
          Telegram Emoji Pack Picker
        </span>
        {selectedId && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-muted hover:text-rose-300"
            onClick={() => onClear?.()}
          >
            Clear custom emoji
          </Button>
        )}
      </div>

      <div className="flex gap-2">
        <Input
          aria-label="Telegram emoji pack link or name"
          placeholder="https://t.me/addemoji/GamingIcons or PackName"
          className="h-8 flex-1 text-xs"
          value={packInput}
          onChange={(e) => setPackInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void handleLoadPack();
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loading}
          onClick={() => void handleLoadPack()}
        >
          {loading ? 'Loading...' : 'Load Pack'}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] font-medium uppercase tracking-wider text-muted">
          Product Packs:
        </span>
        {CURATED_EMOJI_PACK_PRESETS.map((preset) => (
          <button
            key={preset.name}
            type="button"
            disabled={loading}
            title={`https://t.me/addemoji/${preset.name}`}
            onClick={() => void handleLoadPack(preset.name)}
            className={cn(
              'rounded-lg border px-2 py-0.5 text-[11px] transition-colors disabled:opacity-50',
              pack?.name === preset.name
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-border bg-surface text-slate-300 hover:border-slate-600 hover:text-ink',
            )}
          >
            {preset.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-950/40 px-2.5 py-1.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {pack && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] text-muted">
            <span className="truncate font-medium text-ink">{pack.title}</span>
            <span>{pack.emojis.length} emojis</span>
          </div>

          {pack.emojis.length === 0 ? (
            <p className="text-xs text-muted">No custom emojis found in this pack.</p>
          ) : (
            <div className="grid max-h-44 grid-cols-6 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-8">
              {pack.emojis.map((item) => {
                const isSelected = selectedId === item.customEmojiId;
                return (
                  <button
                    key={item.customEmojiId}
                    type="button"
                    title={`ID: ${item.customEmojiId} (${item.fallbackEmoji})`}
                    aria-label={`Select emoji ${item.fallbackEmoji} (${item.customEmojiId})`}
                    aria-pressed={isSelected}
                    onClick={() =>
                      onSelect({
                        customEmojiId: item.customEmojiId,
                        fallbackEmoji: item.fallbackEmoji,
                      })
                    }
                    className={cn(
                      'flex flex-col items-center justify-center gap-1 rounded-lg border p-1.5 transition-colors',
                      isSelected
                        ? 'border-emerald-500 bg-emerald-500/15 text-ink'
                        : 'border-border bg-surface text-muted hover:border-slate-600 hover:bg-slate-800/60 hover:text-ink',
                    )}
                  >
                    <CustomEmojiBadge
                      customEmojiId={item.customEmojiId}
                      fallbackEmoji={item.fallbackEmoji}
                      size="md"
                    />
                    <span className="text-[10px] leading-none text-muted">
                      {item.fallbackEmoji}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
