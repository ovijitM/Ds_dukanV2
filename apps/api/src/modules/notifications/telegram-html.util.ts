import { GrammyError } from 'grammy';
import type { InlineKeyboardMarkup, LinkPreviewOptions, MessageEntity } from 'grammy/types';

export interface TelegramSendExtra {
  parse_mode?: 'HTML';
  reply_markup?: InlineKeyboardMarkup;
  link_preview_options?: LinkPreviewOptions;
  entities?: MessageEntity[];
}

export interface TelegramHtmlApi {
  sendMessage(
    chatId: number | string,
    text: string,
    other?: TelegramSendExtra,
  ): Promise<unknown>;
  editMessageText(
    chatId: number | string,
    messageId: number,
    text: string,
    other?: TelegramSendExtra,
  ): Promise<unknown>;
}

export interface TelegramErrorInfo {
  errorCode: number | null;
  description: string;
  retryAfterSeconds: number | null;
}

const EMOJI_OR_ENTITY_400_PATTERN =
  /CUSTOM_EMOJI_INVALID|custom emoji|can't parse entities|Bad Request: entity/i;

/** Escapes special HTML characters for safe Telegram Bot API HTML formatting. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Renders a `<tg-emoji>` tag when customEmojiId is set, or the escaped fallback emoji otherwise. */
export function renderEmojiTag(
  customEmojiId: string | null | undefined,
  fallbackEmoji: string,
): string {
  const safeFallback = escapeHtml(fallbackEmoji);
  const trimmedId = customEmojiId?.trim();
  if (!trimmedId) {
    return safeFallback;
  }
  return `<tg-emoji emoji-id="${escapeHtml(trimmedId)}">${safeFallback}</tg-emoji>`;
}

/** Strips `<tg-emoji>` wrapper tags while preserving inner fallback emoji text. */
export function stripTgEmojiTags(html: string): string {
  return html
    .replace(/<tg-emoji\b[^>]*>([\s\S]*?)<\/tg-emoji>/gi, '$1')
    .replace(/<\/?tg-emoji\b[^>]*>/gi, '');
}

/** Extracts Telegram error code, description, and retry_after from GrammyError or plain API error objects. */
export function extractTelegramErrorInfo(err: unknown): TelegramErrorInfo {
  if (err instanceof GrammyError) {
    const rawRetry = err.parameters?.retry_after;
    return {
      errorCode: err.error_code,
      description: err.description ?? '',
      retryAfterSeconds:
        typeof rawRetry === 'number' && Number.isFinite(rawRetry) && rawRetry > 0
          ? rawRetry
          : null,
    };
  }

  if (typeof err === 'object' && err !== null) {
    const candidate = err as {
      error_code?: unknown;
      errorCode?: unknown;
      description?: unknown;
      message?: unknown;
      parameters?: { retry_after?: unknown } | null;
    };
    const errorCode =
      typeof candidate.error_code === 'number'
        ? candidate.error_code
        : typeof candidate.errorCode === 'number'
          ? candidate.errorCode
          : null;
    const description =
      typeof candidate.description === 'string'
        ? candidate.description
        : typeof candidate.message === 'string'
          ? candidate.message
          : '';
    const rawRetry = candidate.parameters?.retry_after;
    const retryAfterSeconds =
      typeof rawRetry === 'number' && Number.isFinite(rawRetry) && rawRetry > 0
        ? rawRetry
        : null;
    return { errorCode, description, retryAfterSeconds };
  }

  return { errorCode: null, description: '', retryAfterSeconds: null };
}

/** Returns true when a Telegram HTTP 400 error indicates invalid custom emoji or HTML entity parsing failure. */
export function isTelegramEmojiOrEntity400(err: unknown): boolean {
  const info = extractTelegramErrorInfo(err);
  return info.errorCode === 400 && EMOJI_OR_ENTITY_400_PATTERN.test(info.description);
}

async function executeWithEmojiFallback(
  html: string,
  invoke: (text: string) => Promise<unknown>,
): Promise<unknown> {
  try {
    return await invoke(html);
  } catch (err: unknown) {
    if (!isTelegramEmojiOrEntity400(err)) {
      throw err;
    }
    const strippedHtml = stripTgEmojiTags(html);
    if (strippedHtml === html) {
      throw err;
    }
    return await invoke(strippedHtml);
  }
}

/** Sends an HTML message and retries once with `<tg-emoji>` stripped to fallback emoji on HTTP 400 entity/emoji errors. */
export async function sendHtmlWithEmojiFallback(
  api: TelegramHtmlApi,
  chatId: string | number,
  html: string,
  extra?: TelegramSendExtra,
): Promise<unknown> {
  const payload: TelegramSendExtra = { ...(extra ?? {}), parse_mode: 'HTML' };
  return executeWithEmojiFallback(html, (text) => api.sendMessage(chatId, text, payload));
}

/** Edits an HTML message and retries once with `<tg-emoji>` stripped to fallback emoji on HTTP 400 entity/emoji errors. */
export async function editHtmlWithEmojiFallback(
  api: TelegramHtmlApi,
  chatId: string | number,
  messageId: number,
  html: string,
  extra?: TelegramSendExtra,
): Promise<unknown> {
  const payload: TelegramSendExtra = { ...(extra ?? {}), parse_mode: 'HTML' };
  return executeWithEmojiFallback(html, (text) =>
    api.editMessageText(chatId, messageId, text, payload),
  );
}
