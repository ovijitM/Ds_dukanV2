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
    <div className="rounded-md border border-border bg-slate-50 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-ink">Bot preview</span>
        <span className="rounded bg-white px-2 py-0.5 border border-border">
          {safeFallback} {label || 'Item button'}
        </span>
      </div>
      <p className="mt-1.5 font-mono text-[11px] text-muted break-all">HTML: {htmlMarkup}</p>
    </div>
  );
}
