'use client';

import { CustomEmojiBadge } from './custom-emoji-badge';

interface EmojiPreviewProps {
  customEmojiId?: string | null;
  fallbackEmoji: string;
  label?: string;
}

export function EmojiPreview({ customEmojiId, fallbackEmoji, label }: EmojiPreviewProps) {
  const safeFallback = fallbackEmoji.trim() || '📦';
  const trimmedId = customEmojiId?.trim() || '';
  const safeLabel = label || 'Item button';
  const htmlMarkup = trimmedId
    ? `<tg-emoji emoji-id="${trimmedId}">${safeFallback}</tg-emoji>`
    : safeFallback;
  const buttonPreview = trimmedId
    ? `{ text: "${safeLabel}", icon_custom_emoji_id: "${trimmedId}" }`
    : `{ text: "${safeFallback} ${safeLabel}" }`;

  return (
    <div className="space-y-1.5 rounded-xl border border-border bg-[#0B1120] p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-ink">Bot preview</span>
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-0.5 text-ink">
          <CustomEmojiBadge customEmojiId={trimmedId} fallbackEmoji={safeFallback} size="sm" />
          <span>{safeLabel}</span>
        </span>
      </div>
      <p className="font-mono text-[11px] text-muted break-all">HTML: {htmlMarkup}</p>
      <p className="font-mono text-[11px] text-muted break-all">Button: {buttonPreview}</p>
    </div>
  );
}
