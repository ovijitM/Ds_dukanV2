'use client';

interface EmojiPreviewProps {
  customEmojiId?: string | null;
  fallbackEmoji: string;
  label?: string;
}

export function EmojiPreview({ customEmojiId, fallbackEmoji, label }: EmojiPreviewProps) {
  const safeFallback = fallbackEmoji.trim() || '📦';
  const htmlMarkup = customEmojiId?.trim()
    ? `<tg-emoji emoji-id="${customEmojiId.trim()}">${safeFallback}</tg-emoji>`
    : safeFallback;

  return (
    <div className="rounded-xl border border-border bg-[#0B1120] p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-ink">Bot preview</span>
        <span className="rounded-lg border border-border bg-surface px-2.5 py-0.5 text-ink">
          {safeFallback} {label || 'Item button'}
        </span>
      </div>
      <p className="mt-1.5 font-mono text-[11px] text-muted break-all">HTML: {htmlMarkup}</p>
    </div>
  );
}
