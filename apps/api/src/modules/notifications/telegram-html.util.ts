import { GrammyError } from 'grammy';
import type {
  InlineKeyboardButton,
  InlineKeyboardMarkup,
  KeyboardButton,
  LinkPreviewOptions,
  MessageEntity,
  ReplyKeyboardMarkup,
} from 'grammy/types';

export type TelegramButtonStyle = 'danger' | 'success' | 'primary';
export type TelegramReplyMarkup = InlineKeyboardMarkup | ReplyKeyboardMarkup;

export interface TelegramSendExtra {
  parse_mode?: 'HTML';
  reply_markup?: TelegramReplyMarkup;
  link_preview_options?: LinkPreviewOptions;
  entities?: MessageEntity[];
  message_thread_id?: number;
  reply_to_message_id?: number;
}

export interface TelegramEditExtra {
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
    other?: TelegramEditExtra,
  ): Promise<unknown>;
  deleteMessage?(
    chatId: number | string,
    messageId: number,
  ): Promise<unknown>;
}

export interface TelegramErrorInfo {
  errorCode: number | null;
  description: string;
  retryAfterSeconds: number | null;
}

const EMOJI_OR_ENTITY_400_PATTERN =
  /CUSTOM_EMOJI_INVALID|custom emoji|icon_custom_emoji|BUTTON_CUSTOM_EMOJI|can't parse entities|Bad Request: entity/i;

const buttonFallbackLabels = new WeakMap<object, string>();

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

/**
 * Builds an inline callback button using `icon_custom_emoji_id` when a custom emoji ID is set,
 * or prefixes `fallbackEmoji` directly onto `text` when omitted.
 */
export function buildEmojiCallbackButton(params: {
  text: string;
  callbackData: string;
  customEmojiId?: string | null;
  fallbackEmoji: string;
  style?: TelegramButtonStyle;
}): InlineKeyboardButton.CallbackButton {
  const trimmedId = params.customEmojiId?.trim();
  const safeFallback = params.fallbackEmoji.trim();
  const fallbackLabel = safeFallback ? `${safeFallback} ${params.text}` : params.text;
  const styleField = params.style ? { style: params.style } : {};
  if (trimmedId) {
    const btn: InlineKeyboardButton.CallbackButton = {
      text: params.text,
      callback_data: params.callbackData,
      icon_custom_emoji_id: trimmedId,
      ...styleField,
    };
    buttonFallbackLabels.set(btn, fallbackLabel);
    return btn;
  }
  return {
    text: fallbackLabel,
    callback_data: params.callbackData,
    ...styleField,
  };
}

/**
 * Builds a persistent Reply Keyboard button using Bot API 9.4 `icon_custom_emoji_id` and `style`
 * with automatic fallback label preservation when Telegram rejects custom emojis.
 */
export function buildEmojiReplyButton(params: {
  text: string;
  customEmojiId?: string | null;
  fallbackEmoji: string;
  style?: TelegramButtonStyle;
}): KeyboardButton.CommonButton {
  const trimmedId = params.customEmojiId?.trim();
  const safeFallback = params.fallbackEmoji.trim();
  const fallbackLabel = safeFallback ? `${safeFallback} ${params.text}` : params.text;
  const styleField = params.style ? { style: params.style } : {};
  if (trimmedId) {
    const btn: KeyboardButton.CommonButton = {
      text: params.text,
      icon_custom_emoji_id: trimmedId,
      ...styleField,
    };
    buttonFallbackLabels.set(btn, fallbackLabel);
    return btn;
  }
  return {
    text: fallbackLabel,
    ...styleField,
  };
}

/**
 * Clones `extra` and strips `icon_custom_emoji_id` from any inline or reply keyboard buttons,
 * restoring fallback Unicode emoji labels recorded by `buildEmojiCallbackButton` / `buildEmojiReplyButton`.
 */
export function stripReplyMarkupCustomEmojis(extra?: TelegramSendExtra): {
  extra: TelegramSendExtra | undefined;
  changed: boolean;
} {
  if (!extra || !extra.reply_markup) {
    return { extra, changed: false };
  }

  if ('inline_keyboard' in extra.reply_markup && Array.isArray(extra.reply_markup.inline_keyboard)) {
    let changed = false;
    const clonedRows: InlineKeyboardButton[][] = extra.reply_markup.inline_keyboard.map((row) =>
      row.map((btn) => {
        if ('icon_custom_emoji_id' in btn && btn.icon_custom_emoji_id !== undefined) {
          changed = true;
          const copy = { ...btn };
          delete copy.icon_custom_emoji_id;
          copy.text = buttonFallbackLabels.get(btn) ?? btn.text;
          return copy;
        }
        return { ...btn };
      }),
    );

    if (!changed) {
      return { extra, changed: false };
    }

    return {
      extra: {
        ...extra,
        reply_markup: {
          ...extra.reply_markup,
          inline_keyboard: clonedRows,
        },
      },
      changed: true,
    };
  }

  if ('keyboard' in extra.reply_markup && Array.isArray(extra.reply_markup.keyboard)) {
    let changed = false;
    const clonedRows: KeyboardButton[][] = extra.reply_markup.keyboard.map((row) =>
      row.map((btn) => {
        if (typeof btn === 'object' && btn !== null && 'icon_custom_emoji_id' in btn && btn.icon_custom_emoji_id !== undefined) {
          changed = true;
          const copy = { ...btn };
          delete copy.icon_custom_emoji_id;
          copy.text = buttonFallbackLabels.get(btn) ?? btn.text;
          return copy;
        }
        return typeof btn === 'object' && btn !== null ? { ...btn } : btn;
      }),
    );

    if (!changed) {
      return { extra, changed: false };
    }

    return {
      extra: {
        ...extra,
        reply_markup: {
          ...extra.reply_markup,
          keyboard: clonedRows,
        },
      },
      changed: true,
    };
  }

  return { extra, changed: false };
}

/** Runs any Telegram send/edit and retries once with custom emojis replaced by their Unicode fallback. */
export async function executeWithEmojiFallback(
  html: string,
  extra: TelegramSendExtra | undefined,
  invoke: (text: string, resolvedExtra: TelegramSendExtra | undefined) => Promise<unknown>,
): Promise<unknown> {
  try {
    return await invoke(html, extra);
  } catch (err: unknown) {
    if (!isTelegramEmojiOrEntity400(err)) {
      throw err;
    }
    const strippedHtml = stripTgEmojiTags(html);
    const strippedMarkup = stripReplyMarkupCustomEmojis(extra);
    if (strippedHtml === html && !strippedMarkup.changed) {
      throw err;
    }
    return await invoke(strippedHtml, strippedMarkup.extra);
  }
}

/** Sends an HTML message and retries once with custom emojis stripped to fallback emoji on HTTP 400 entity/emoji errors. */
export async function sendHtmlWithEmojiFallback(
  api: TelegramHtmlApi,
  chatId: string | number,
  html: string,
  extra?: TelegramSendExtra,
): Promise<unknown> {
  const payload: TelegramSendExtra = { ...(extra ?? {}), parse_mode: 'HTML' };
  return executeWithEmojiFallback(html, payload, (text, resolvedExtra) =>
    api.sendMessage(chatId, text, resolvedExtra),
  );
}

/** Edits an HTML message and retries once with custom emojis stripped to fallback emoji on HTTP 400 entity/emoji errors. */
export async function editHtmlWithEmojiFallback(
  api: TelegramHtmlApi,
  chatId: string | number,
  messageId: number,
  html: string,
  extra?: TelegramSendExtra,
): Promise<unknown> {
  const inlineMarkup =
    extra?.reply_markup && 'inline_keyboard' in extra.reply_markup
      ? extra.reply_markup
      : undefined;
  const payload: TelegramEditExtra = {
    ...(extra ?? {}),
    ...(inlineMarkup ? { reply_markup: inlineMarkup } : { reply_markup: undefined }),
    parse_mode: 'HTML',
  };
  return executeWithEmojiFallback(html, payload, (text, resolvedExtra) =>
    api.editMessageText(chatId, messageId, text, resolvedExtra as TelegramEditExtra | undefined),
  );
}
