'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn';

const VALID_CUSTOM_EMOJI_ID = /^\d{6,30}$/;

interface CustomEmojiBadgeProps {
  customEmojiId?: string | null;
  fallbackEmoji: string;
  size?: 'sm' | 'md';
  className?: string;
}

export function CustomEmojiBadge({
  customEmojiId,
  fallbackEmoji,
  size = 'sm',
  className,
}: CustomEmojiBadgeProps) {
  const safeFallback = fallbackEmoji.trim() || '📦';
  const trimmedId = customEmojiId?.trim() ?? '';
  const isValidId = VALID_CUSTOM_EMOJI_ID.test(trimmedId);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [trimmedId]);

  if (isValidId && !imgError) {
    return (
      <img
        src={`/api/v1/catalog/emojis/${trimmedId}/image`}
        alt={safeFallback}
        onError={() => setImgError(true)}
        className={cn(
          size === 'md' ? 'h-5 w-5' : 'h-4 w-4',
          'inline-block shrink-0 rounded-sm object-contain align-middle',
          className,
        )}
      />
    );
  }

  return (
    <span className={cn('inline-block shrink-0 align-middle leading-none', className)}>
      {safeFallback}
    </span>
  );
}
