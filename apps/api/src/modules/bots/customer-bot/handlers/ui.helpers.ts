import { Logger } from '@nestjs/common';
import { CATALOG_EMOJI_IDS, tgEmoji, UI_EMOJI_IDS, type UiEmoji } from '../../../notifications/custom-emojis';
import { withButtonIcons } from '../../../notifications/button-icons';
import { UserStatus } from '@dsdukan/shared';
import { InlineKeyboard } from 'grammy';
import type { InlineKeyboardMarkup, ReplyKeyboardMarkup } from 'grammy/types';
import { CUSTOMER_COPY } from '../../../notifications/customer-copy';
import {
  buildEmojiCallbackButton,
  buildEmojiReplyButton,
  editHtmlWithEmojiFallback,
  executeWithEmojiFallback,
  extractTelegramErrorInfo,
  renderEmojiTag,
  sendHtmlWithEmojiFallback,
  TelegramEditExtra,
  TelegramHtmlApi,
} from '../../../notifications/telegram-html.util';
import { SystemSettingsView } from '../../../settings/settings.service';
import { UserView } from '../../../users/users.service';
import {
  createInitialCustomerSession,
  CustomerBotContext,
  CustomerSessionData,
} from '../customer-bot.context';
import { CustomerBotHandlerDeps, RequiredChannelConfig } from './types';

const CHANNEL_VERIFY_CACHE_TTL_MS = 5 * 60 * 1000;
const channelGateLogger = new Logger('CustomerBotChannelGate');

function extractMessageId(result: unknown): number | null {
  if (typeof result === 'object' && result !== null && 'message_id' in result) {
    const id = (result as { message_id?: unknown }).message_id;
    return typeof id === 'number' ? id : null;
  }
  return null;
}

export function toTelegramHtmlApi(ctx: CustomerBotContext): TelegramHtmlApi {
  return {
    sendMessage: (chatId, text, extra) => ctx.api.sendMessage(chatId, text, extra),
    editMessageText: (chatId, msgId, text, extra?: TelegramEditExtra) =>
      ctx.api.editMessageText(chatId, msgId, text, extra),
    deleteMessage: (chatId, msgId) => ctx.api.deleteMessage(chatId, msgId),
  };
}

export async function safeAnswerCallback(ctx: CustomerBotContext, text?: string): Promise<void> {
  if (!ctx.callbackQuery) {
    return;
  }
  await ctx.answerCallbackQuery(text ? { text } : undefined).catch(() => undefined);
}

export async function renderScreen(
  ctx: CustomerBotContext,
  html: string,
  keyboard?: InlineKeyboard,
  options?: {
    forceNewMessage?: boolean;
    keepPreviousMessage?: boolean;
    skipSendOnMissingEdit?: boolean;
  },
): Promise<number | null> {
  const chatId = ctx.chat?.id ?? ctx.from?.id;
  if (chatId === undefined) {
    return null;
  }

  const api = toTelegramHtmlApi(ctx);
  const extra = withButtonIcons(keyboard ? { reply_markup: keyboard } : undefined);
  const editMsgId = ctx.callbackQuery?.message?.message_id;

  if (!options?.forceNewMessage && typeof editMsgId === 'number') {
    try {
      await editHtmlWithEmojiFallback(api, chatId, editMsgId, html, extra);
      ctx.session.activeMessageId = editMsgId;
      return editMsgId;
    } catch (err: unknown) {
      const info = extractTelegramErrorInfo(err);
      if (info.errorCode === 400 && /message is not modified/i.test(info.description)) {
        ctx.session.activeMessageId = editMsgId;
        return editMsgId;
      }
      if (
        info.errorCode === 400 &&
        /message to edit not found|message can't be edited|there is no text in the message to edit/i.test(
          info.description,
        )
      ) {
        if (options?.skipSendOnMissingEdit && /message to edit not found/i.test(info.description)) {
          return null;
        }
        if (!options?.keepPreviousMessage) {
          await ctx.api.deleteMessage(chatId, editMsgId).catch(() => undefined);
        }
        const sent = await sendHtmlWithEmojiFallback(api, chatId, html, extra);
        const newMsgId = extractMessageId(sent);
        ctx.session.activeMessageId = newMsgId;
        return newMsgId;
      }
      throw err;
    }
  }

  const prevMsgId = ctx.session?.activeMessageId ?? (typeof editMsgId === 'number' ? editMsgId : null);
  if (!options?.keepPreviousMessage && typeof prevMsgId === 'number') {
    await ctx.api.deleteMessage(chatId, prevMsgId).catch(() => undefined);
    ctx.session.activeMessageId = null;
  }

  const sent = await sendHtmlWithEmojiFallback(api, chatId, html, extra);
  const newMsgId = extractMessageId(sent);
  if (typeof newMsgId === 'number') {
    ctx.session.activeMessageId = newMsgId;
  }
  return newMsgId;
}

/** For sends that bypass renderScreen (photos, captions): adds button icons with the Unicode fallback. */
export async function sendWithButtonIcons<T>(
  keyboard: InlineKeyboard,
  send: (replyMarkup: InlineKeyboardMarkup) => Promise<T>,
): Promise<T> {
  const result = await executeWithEmojiFallback(
    '',
    withButtonIcons({ reply_markup: keyboard }),
    (_text, extra) => send((extra?.reply_markup as InlineKeyboardMarkup | undefined) ?? keyboard),
  );
  return result as T;
}

export function resetSession(
  ctx: CustomerBotContext,
  options?: { clearActiveMessage?: boolean },
): void {
  const activeMessageId = options?.clearActiveMessage
    ? null
    : (ctx.session?.activeMessageId ?? null);
  const channelVerifiedAt = ctx.session?.channelVerifiedAt ?? null;
  ctx.session = {
    ...createInitialCustomerSession(),
    activeMessageId,
    channelVerifiedAt,
  };
}

export function setSessionState(
  ctx: CustomerBotContext,
  patch: Partial<CustomerSessionData>,
): void {
  ctx.session = {
    ...createInitialCustomerSession(),
    activeMessageId: ctx.session?.activeMessageId ?? null,
    channelVerifiedAt: ctx.session?.channelVerifiedAt ?? null,
    ...patch,
  };
}

/** Renders only a custom Telegram emoji tag when configured; suppresses Unicode fallback emojis. */
export function renderCustomEmojiOnly(
  customEmojiId: string | null | undefined,
  fallbackEmoji: string,
): string {
  const trimmedId = customEmojiId?.trim();
  if (!trimmedId) {
    return '';
  }
  return renderEmojiTag(trimmedId, fallbackEmoji);
}

/** Builds a catalog inline button that uses customEmojiId when configured, or clean text-only otherwise. */
export function buildCatalogButton(params: {
  text: string;
  callbackData: string;
  customEmojiId?: string | null;
  fallbackEmoji: string;
}): ReturnType<typeof buildEmojiCallbackButton> {
  const trimmedId = params.customEmojiId?.trim();
  return buildEmojiCallbackButton({
    text: params.text,
    callbackData: params.callbackData,
    customEmojiId: trimmedId || null,
    fallbackEmoji: trimmedId ? params.fallbackEmoji : '',
  });
}

export function formatCatalogListLine(emojiTag: string, htmlBody: string): string {
  return emojiTag ? `${emojiTag} ${htmlBody}` : `• ${htmlBody}`;
}

export function menuButton(
  text: string,
  callbackData: string,
  emoji: UiEmoji,
  customEmojiId: string = UI_EMOJI_IDS[emoji],
): ReturnType<typeof buildEmojiCallbackButton> {
  return buildEmojiCallbackButton({
    text,
    callbackData,
    customEmojiId,
    fallbackEmoji: emoji,
  });
}

export function homeMenuKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .add(menuButton('Discover Products', 'cat:root', '🎮', CATALOG_EMOJI_IDS.shop))
    .row()
    .add(menuButton('Search Games', 'cat:search', '🔍'))
    .add(menuButton('My Orders', 'orders:1', '🧾'))
    .row()
    .add(menuButton('My Wallet', 'wallet:home', '👛'))
    .add(menuButton('Top Up Wallet', 'topup:home', '💳'))
    .row()
    .add(menuButton('Player Check', 'nick:home', '🔎'))
    .add(menuButton('Referrals', 'ref:home', '🤝'))
    .row()
    .add(menuButton('Customer Support', 'support:home', '🛟'));
}

/** Collapsible bottom Reply Keyboard (⊞ icon in Telegram input bar) with animated icons. */
export function buildPersistentMenuMarkup(): ReplyKeyboardMarkup {
  return {
    keyboard: [
      [
        buildEmojiReplyButton({ text: 'Discover Products', customEmojiId: CATALOG_EMOJI_IDS.shop, fallbackEmoji: '🎮' }),
        buildEmojiReplyButton({ text: 'My Wallet', customEmojiId: UI_EMOJI_IDS['👛'], fallbackEmoji: '👛' }),
      ],
      [
        buildEmojiReplyButton({ text: 'My Orders', customEmojiId: UI_EMOJI_IDS['🧾'], fallbackEmoji: '🧾' }),
        buildEmojiReplyButton({ text: 'PUBG UC ( AUTO )', customEmojiId: CATALOG_EMOJI_IDS.pubgUc, fallbackEmoji: '⚡' }),
      ],
      [
        buildEmojiReplyButton({ text: 'Search Games', customEmojiId: UI_EMOJI_IDS['🔍'], fallbackEmoji: '🔍' }),
        buildEmojiReplyButton({ text: 'Player Name Check', customEmojiId: UI_EMOJI_IDS['🔎'], fallbackEmoji: '🔎' }),
      ],
      [
        buildEmojiReplyButton({
          text: 'Top Up Wallet',
          customEmojiId: UI_EMOJI_IDS['💳'],
          fallbackEmoji: '💳',
          style: 'success',
        }),
      ],
      [
        buildEmojiReplyButton({ text: 'Referral Program', customEmojiId: UI_EMOJI_IDS['🤝'], fallbackEmoji: '🤝' }),
        buildEmojiReplyButton({ text: 'Support', customEmojiId: UI_EMOJI_IDS['🛟'], fallbackEmoji: '🛟' }),
      ],
    ],
    resize_keyboard: true,
    is_persistent: false,
    input_field_placeholder: 'Tap Quick Menu or type a command...',
  };
}

export type PersistentMenuAction =
  | 'discover_products'
  | 'my_wallet'
  | 'my_orders'
  | 'pubg_auto'
  | 'game_top_up'
  | 'search_games'
  | 'player_check'
  | 'topup_wallet'
  | 'referrals'
  | 'support';

export function matchPersistentMenuAction(rawText: string): PersistentMenuAction | null {
  const normalized = rawText
    .trim()
    .replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/gu, '')
    .toLowerCase();
  switch (normalized) {
    case 'discover products':
    case 'browse store':
    case 'voucher products':
      return 'discover_products';
    case 'my wallet':
    case 'wallet':
      return 'my_wallet';
    case 'my orders':
      return 'my_orders';
    case 'pubg uc ( auto )':
    case 'pubg uc (auto)':
    case 'pubg auto':
      return 'pubg_auto';
    case 'game top-up':
    case 'topup games':
      return 'game_top_up';
    case 'search games':
      return 'search_games';
    case 'player name check':
    case 'player name & region check':
      return 'player_check';
    case 'top up wallet':
      return 'topup_wallet';
    case 'referral program':
      return 'referrals';
    case 'support':
    case 'customer support':
      return 'support';
    default:
      return null;
  }
}

export async function sendPersistentMenuDock(ctx: CustomerBotContext): Promise<void> {
  const chatId = ctx.chat?.id ?? ctx.from?.id;
  if (chatId === undefined) return;
  await sendHtmlWithEmojiFallback(
    toTelegramHtmlApi(ctx),
    chatId,
    `${tgEmoji('⚡')} <b>Quick Menu ready</b> — tap the ⊞ button below anytime.`,
    { reply_markup: buildPersistentMenuMarkup() },
  );
}

export function homeOnlyKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text('Home', 'nav:home');
}

export function supportHomeKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('New Support Ticket', 'support:new')
    .row()
    .text('My Tickets', 'support:tickets:1')
    .row()
    .text('Home', 'nav:home');
}

export function shortfallKeyboard(packageId: string): InlineKeyboard {
  return new InlineKeyboard()
    .text('Top Up Wallet', 'topup:home')
    .row()
    .text('Back', `pkg:${packageId}`)
    .text('Home', 'nav:home');
}

export async function ensureUser(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
): Promise<UserView | null> {
  if (!ctx.from) {
    return null;
  }
  const telegramId = String(ctx.from.id);
  const existing = await deps.usersService.findByTelegramId(telegramId);
  if (existing) {
    return existing;
  }
  const registered = await deps.usersService.registerOrLoad({
    telegramId,
    username: ctx.from.username ?? null,
    firstName: ctx.from.first_name ?? null,
    lastName: ctx.from.last_name ?? null,
  });
  return registered.user;
}

export async function guardNotBlocked(ctx: CustomerBotContext, user: UserView): Promise<boolean> {
  if (user.status === UserStatus.BLOCKED) {
    resetSession(ctx);
    await renderScreen(ctx, CUSTOMER_COPY.restricted(user.restrictionReason));
    return false;
  }
  return true;
}

export async function guardActiveAccount(
  ctx: CustomerBotContext,
  user: UserView,
): Promise<boolean> {
  if (user.status === UserStatus.BLOCKED || user.status === UserStatus.RESTRICTED) {
    resetSession(ctx);
    await renderScreen(
      ctx,
      CUSTOMER_COPY.restricted(user.restrictionReason),
      homeOnlyKeyboard(),
    );
    return false;
  }
  return true;
}

export const guardCanOrder = guardActiveAccount;
export const guardCanDeposit = guardActiveAccount;

export async function guardStoreOpen(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
): Promise<SystemSettingsView | null> {
  const settings = await deps.settingsService.getFreshSettings();
  if (settings.maintenanceMode) {
    await renderScreen(
      ctx,
      CUSTOMER_COPY.maintenance(settings.maintenanceMessage),
      homeOnlyKeyboard(),
    );
    return null;
  }
  return settings;
}

export async function showHomeScreen(
  ctx: CustomerBotContext,
  user: UserView,
  referredByApplied = false,
  options?: { forceNewMessage?: boolean },
): Promise<void> {
  const html = CUSTOMER_COPY.welcome({
    firstName: user.firstName,
    balance: user.walletBalance,
    referralCode: user.referralCode,
    referredByApplied,
  });
  await renderScreen(ctx, html, homeMenuKeyboard(), options);
}

export function channelJoinKeyboard(channelUrl: string): InlineKeyboard {
  return new InlineKeyboard()
    .url('📢 Join Channel', channelUrl)
    .row()
    .text("✅ I've Joined", 'channel:verify');
}

export async function checkChannelSubscription(
  ctx: CustomerBotContext,
  channel: RequiredChannelConfig | undefined,
  options?: { bypassCache?: boolean },
): Promise<boolean> {
  if (!channel?.enabled || !channel.chatId.trim() || !ctx.from) {
    return true;
  }

  const verifiedAt = ctx.session?.channelVerifiedAt;
  if (
    !options?.bypassCache &&
    typeof verifiedAt === 'number' &&
    Date.now() - verifiedAt < CHANNEL_VERIFY_CACHE_TTL_MS
  ) {
    return true;
  }

  try {
    const member = await ctx.api.getChatMember(channel.chatId.trim(), ctx.from.id);
    const status = member?.status;
    const isSubscribed =
      status === 'creator' ||
      status === 'administrator' ||
      status === 'member' ||
      (status === 'restricted' && Boolean((member as { is_member?: boolean }).is_member));

    if (isSubscribed) {
      if (ctx.session) {
        ctx.session.channelVerifiedAt = Date.now();
      }
      return true;
    }

    if (ctx.session) {
      ctx.session.channelVerifiedAt = null;
    }
    return false;
  } catch (err: unknown) {
    const info = extractTelegramErrorInfo(err);
    channelGateLogger.warn(
      `Failed checking channel membership for user=${ctx.from.id} channel=${channel.chatId}: code=${info.errorCode ?? 'unknown'} ${info.description}. Ensure the Customer Bot is an Admin of ${channel.chatId}.`,
    );
    if (ctx.session) {
      ctx.session.channelVerifiedAt = null;
    }
    return false;
  }
}

export async function showChannelJoinGate(
  ctx: CustomerBotContext,
  channel: RequiredChannelConfig,
  options?: { forceNewMessage?: boolean },
): Promise<void> {
  const label = channel.label?.trim() || channel.chatId.trim();
  const html = CUSTOMER_COPY.channelSubscriptionRequired({
    channelLabel: label,
    channelUrl: channel.url,
  });
  await renderScreen(ctx, html, channelJoinKeyboard(channel.url), options);
}
