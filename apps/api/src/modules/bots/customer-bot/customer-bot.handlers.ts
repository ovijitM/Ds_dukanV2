import { randomBytes } from 'node:crypto';
import {
  BSC_MIN_CONFIRMATIONS,
  compareUsdt,
  DepositMethod,
  DepositStatus,
  FulfillmentMode,
  getReferralTier,
  InputFieldType,
  InputSchemaFieldDto,
  multiplyUsdt,
  REFERRAL_TIERS,
  subUsdt,
  txHashSchema,
  UserStatus,
  OrderStatus,
  TicketTopic,
  TicketAttachmentDto,
  verifyBinanceFallbackSchema,
  verifyBybitDepositSchema,
} from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Bot, InlineKeyboard } from 'grammy';
import type { ReplyKeyboardMarkup } from 'grammy/types';
import { CategoriesService, CategoryView } from '../../catalog/categories.service';
import { PackagesService, PackageView } from '../../catalog/packages.service';
import { ProductsService, ProductView } from '../../catalog/products.service';
import { CUSTOMER_COPY } from '../../notifications/customer-copy';
import {
  buildEmojiCallbackButton,
  buildEmojiReplyButton,
  editHtmlWithEmojiFallback,
  escapeHtml,
  extractTelegramErrorInfo,
  renderEmojiTag,
  sendHtmlWithEmojiFallback,
  TelegramEditExtra,
  TelegramHtmlApi,
  TelegramSendExtra,
} from '../../notifications/telegram-html.util';
import { CustomerOrderView, OrdersService } from '../../orders/orders.service';
import { PaymentsService } from '../../payments/payments.service';
import { DepositVerificationResult, DepositView } from '../../payments/payments.types';
import { SettingsService, SystemSettingsView } from '../../settings/settings.service';
import { UsersService, UserView } from '../../users/users.service';
import { WalletService, WalletTxView } from '../../wallet/wallet.service';
import { FulfillmentService } from '../../fulfillment/fulfillment.service';
import { ManualFulfillmentService } from '../../fulfillment/manual-fulfillment.service';
import { SupportService } from '../../support/support.service';
import {
  createInitialCustomerSession,
  CustomerBotContext,
  PendingDepositDraft,
  PendingOrderDraft,
} from './customer-bot.context';

const CATALOG_PAGE_SIZE = 12;
const ORDERS_PAGE_SIZE = 5;
const WALLET_LEDGER_PAGE_SIZE = 5;
const DEPOSITS_PAGE_SIZE = 5;

export interface CustomerBotHandlerDeps {
  usersService: UsersService;
  walletService: WalletService;
  categoriesService: CategoriesService;
  productsService: ProductsService;
  packagesService: PackagesService;
  ordersService: OrdersService;
  settingsService: SettingsService;
  paymentsService: PaymentsService;
  fulfillmentService?: FulfillmentService;
  manualFulfillmentService?: ManualFulfillmentService;
  supportService?: SupportService;
}

function toTelegramHtmlApi(ctx: CustomerBotContext): TelegramHtmlApi {
  return {
    sendMessage: (chatId, text, extra) => ctx.api.sendMessage(chatId, text, extra),
    editMessageText: (chatId, msgId, text, extra?: TelegramEditExtra) =>
      ctx.api.editMessageText(chatId, msgId, text, extra),
  };
}

async function safeAnswerCallback(ctx: CustomerBotContext, text?: string): Promise<void> {
  if (!ctx.callbackQuery) {
    return;
  }
  await ctx.answerCallbackQuery(text ? { text } : undefined).catch(() => undefined);
}

async function renderScreen(
  ctx: CustomerBotContext,
  html: string,
  keyboard?: InlineKeyboard,
  options?: { forceNewMessage?: boolean },
): Promise<void> {
  const chatId = ctx.chat?.id ?? ctx.from?.id;
  if (chatId === undefined) {
    return;
  }

  const api = toTelegramHtmlApi(ctx);
  const extra: TelegramSendExtra | undefined = keyboard ? { reply_markup: keyboard } : undefined;
  const editMsgId = ctx.callbackQuery?.message?.message_id;

  if (!options?.forceNewMessage && typeof editMsgId === 'number') {
    try {
      await editHtmlWithEmojiFallback(api, chatId, editMsgId, html, extra);
      return;
    } catch (err: unknown) {
      const info = extractTelegramErrorInfo(err);
      if (info.errorCode === 400 && /message is not modified/i.test(info.description)) {
        return;
      }
      if (
        info.errorCode === 400 &&
        /message to edit not found|message can't be edited|there is no text in the message to edit/i.test(
          info.description,
        )
      ) {
        await sendHtmlWithEmojiFallback(api, chatId, html, extra);
        return;
      }
      throw err;
    }
  }

  await sendHtmlWithEmojiFallback(api, chatId, html, extra);
}

function resetSession(ctx: CustomerBotContext): void {
  ctx.session = createInitialCustomerSession();
}

/** Renders only a custom Telegram emoji tag when configured; suppresses Unicode fallback emojis. */
function renderCustomEmojiOnly(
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
function buildCatalogButton(params: {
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

function formatCatalogListLine(emojiTag: string, htmlBody: string): string {
  return emojiTag ? `${emojiTag} ${htmlBody}` : `• ${htmlBody}`;
}

function homeMenuKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('Discover Products', 'cat:root')
    .text('Search Games', 'cat:search')
    .row()
    .text('My Orders', 'orders:1')
    .text('Wallet', 'wallet:home')
    .row()
    .text('Referral Program', 'ref:home')
    .text('Top Up Wallet', 'topup:home')
    .row()
    .text('Player Name Check', 'nick:home')
    .text('Customer Support', 'support:home');
}

/** Collapsible bottom Reply Keyboard (⊞ icon in Telegram input bar) with clean text-only labels. */
export function buildPersistentMenuMarkup(): ReplyKeyboardMarkup {
  return {
    keyboard: [
      [
        buildEmojiReplyButton({ text: 'Discover Products', fallbackEmoji: '' }),
        buildEmojiReplyButton({ text: 'My Wallet', fallbackEmoji: '' }),
      ],
      [
        buildEmojiReplyButton({ text: 'My Orders', fallbackEmoji: '' }),
        buildEmojiReplyButton({ text: 'Game Top-Up', fallbackEmoji: '' }),
      ],
      [
        buildEmojiReplyButton({ text: 'Search Games', fallbackEmoji: '' }),
        buildEmojiReplyButton({ text: 'Player Name Check', fallbackEmoji: '' }),
      ],
      [
        buildEmojiReplyButton({
          text: 'Top Up Wallet',
          fallbackEmoji: '',
          style: 'success',
        }),
      ],
      [
        buildEmojiReplyButton({ text: 'Referral Program', fallbackEmoji: '' }),
        buildEmojiReplyButton({ text: 'Support', fallbackEmoji: '' }),
      ],
    ],
    resize_keyboard: true,
    is_persistent: false,
    input_field_placeholder: 'Tap Quick Menu or type a command...',
  };
}

type PersistentMenuAction =
  | 'discover_products'
  | 'my_wallet'
  | 'my_orders'
  | 'game_top_up'
  | 'search_games'
  | 'player_check'
  | 'topup_wallet'
  | 'referrals'
  | 'support';

function matchPersistentMenuAction(rawText: string): PersistentMenuAction | null {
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

async function sendPersistentMenuDock(ctx: CustomerBotContext): Promise<void> {
  const chatId = ctx.chat?.id ?? ctx.from?.id;
  if (chatId === undefined) return;
  await sendHtmlWithEmojiFallback(
    toTelegramHtmlApi(ctx),
    chatId,
    '⚡ <b>Quick Menu ready</b> — tap the ⊞ button below anytime.',
    { reply_markup: buildPersistentMenuMarkup() },
  );
}

function homeOnlyKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text('Home', 'nav:home');
}

function supportHomeKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text('New Support Ticket', 'support:new').row()
    .text('My Tickets', 'support:tickets:1').row().text('Home', 'nav:home');
}

function supportTicketHtml(ticket: Awaited<ReturnType<SupportService['getUserTicketById']>>): string {
  const lines = [`🛟 <b>${escapeHtml(ticket.ticketCode)}</b> · ${escapeHtml(ticket.status)}`, `Topic: ${escapeHtml(ticket.topic)}`, ''];
  for (const message of ticket.messages) {
    lines.push(`<b>${message.senderType === 'CUSTOMER' ? 'You' : 'Support'}:</b> ${escapeHtml(message.text) || '(attachment)'}`);
    for (const attachment of message.attachments) lines.push(`📎 ${escapeHtml(attachment.fileName)}`);
    lines.push('');
  }
  return lines.join('\n');
}

function shortfallKeyboard(packageId: string): InlineKeyboard {
  return new InlineKeyboard()
    .text('Top Up Wallet', 'topup:home')
    .row()
    .text('Back', `pkg:${packageId}`)
    .text('Home', 'nav:home');
}

function buildQuantityOptions(minQuantity: number, maxAllowed: number): number[] {
  if (maxAllowed < minQuantity) {
    return [];
  }
  if (maxAllowed - minQuantity <= 9) {
    const out: number[] = [];
    for (let q = minQuantity; q <= maxAllowed; q += 1) {
      out.push(q);
    }
    return out;
  }
  const mid = Math.floor((minQuantity + maxAllowed) / 2);
  const set = new Set<number>([minQuantity, minQuantity + 1, minQuantity + 2, mid, maxAllowed]);
  return Array.from(set).sort((a, b) => a - b);
}

function getSortedInputSchema(product: ProductView): InputSchemaFieldDto[] {
  return [...(product.inputSchema ?? [])].sort((a, b) => a.stepOrder - b.stepOrder);
}

function validateInputField(
  field: InputSchemaFieldDto,
  rawText: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const value = rawText.trim();
  if (value.length === 0) {
    if (field.required) {
      return { ok: false, error: `${field.label} is required.` };
    }
    return { ok: true, value: '' };
  }

  if (field.type === InputFieldType.SELECT) {
    if (!Array.isArray(field.options) || !field.options.includes(value)) {
      return { ok: false, error: `Please select a valid option for ${field.label}.` };
    }
  } else if (field.type === InputFieldType.NUMBER && !/^-?\d+(\.\d+)?$/.test(value)) {
    return { ok: false, error: `${field.label} must be a valid number.` };
  } else if (field.type === InputFieldType.EMAIL && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return { ok: false, error: `${field.label} must be a valid email address.` };
  }

  if (field.validationRegex) {
    try {
      const regex = new RegExp(field.validationRegex);
      if (!regex.test(value)) {
        return { ok: false, error: `Invalid format for ${field.label}.` };
      }
    } catch {
      return { ok: false, error: `Invalid validation configuration for ${field.label}.` };
    }
  }

  return { ok: true, value };
}

async function ensureUser(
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

async function guardNotBlocked(ctx: CustomerBotContext, user: UserView): Promise<boolean> {
  if (user.status === UserStatus.BLOCKED) {
    resetSession(ctx);
    await renderScreen(ctx, CUSTOMER_COPY.restricted(user.restrictionReason));
    return false;
  }
  return true;
}

async function guardActiveAccount(ctx: CustomerBotContext, user: UserView): Promise<boolean> {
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

const guardCanOrder = guardActiveAccount;
const guardCanDeposit = guardActiveAccount;

async function guardStoreOpen(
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

function buildInputPromptView(params: {
  product: ProductView;
  pkg: PackageView;
  quantity: number;
  field: InputSchemaFieldDto;
  stepIndex: number;
  totalSteps: number;
  errorNote?: string;
}): { html: string; keyboard: InlineKeyboard } {
  const { product, pkg, quantity, field, stepIndex, totalSteps, errorNote } = params;
  const lines = [
    `📝 <b>Order Details (${stepIndex + 1}/${totalSteps})</b>`,
    `📦 <b>${escapeHtml(product.name)} — ${escapeHtml(pkg.name)}</b> (x${quantity})`,
    '',
  ];
  if (errorNote) {
    lines.push(`⚠️ ${escapeHtml(errorNote)}`, '');
  }
  lines.push(`Please enter <b>${escapeHtml(field.label)}</b>:`);
  if (field.placeholder?.trim()) {
    lines.push(`<i>Hint: ${escapeHtml(field.placeholder.trim())}</i>`);
  }

  const keyboard = new InlineKeyboard();
  if (field.type === InputFieldType.SELECT && Array.isArray(field.options)) {
    for (let i = 0; i < field.options.length; i += 1) {
      keyboard.text(field.options[i]!, `inp:sel:${i}`);
      if (i % 2 === 1 || i === field.options.length - 1) {
        keyboard.row();
      }
    }
  }
  if (!field.required) {
    keyboard.text('Skip', 'inp:skip').row();
  }
  keyboard.text('Cancel', 'buy:cancel');

  return { html: lines.join('\n'), keyboard };
}

function buildMaskedCustomerInputs(
  schema: InputSchemaFieldDto[],
  rawInputs: Record<string, string>,
): Record<string, string> {
  const masked: Record<string, string> = {};
  for (const field of schema) {
    const val = rawInputs[field.key];
    if (val === undefined || val.length === 0) {
      continue;
    }
    masked[field.label] = field.isSensitive ? '••••••' : val;
  }
  return masked;
}

async function enterConfirmationStep(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  product: ProductView,
  pkg: PackageView,
  draft: PendingOrderDraft,
  forceNewMessage = false,
): Promise<void> {
  const totalAmount = multiplyUsdt(pkg.price, draft.quantity);
  if (compareUsdt(user.walletBalance, totalAmount) < 0) {
    resetSession(ctx);
    const shortfallAmount = subUsdt(totalAmount, user.walletBalance);
    await renderScreen(
      ctx,
      CUSTOMER_COPY.shortfall({
        requiredAmount: totalAmount,
        currentBalance: user.walletBalance,
        shortfallAmount,
      }),
      shortfallKeyboard(pkg.id),
      { forceNewMessage },
    );
    return;
  }

  const balanceAfter = subUsdt(user.walletBalance, totalAmount);
  const sortedSchema = getSortedInputSchema(product);
  const maskedInputs = buildMaskedCustomerInputs(sortedSchema, draft.customerInputs);
  const idempotencyKey =
    draft.pendingOrderIdempotencyKey ?? `tg_${user.id}_${randomBytes(12).toString('hex')}`;

  ctx.session = {
    step: 'CONFIRMING_ORDER',
    pendingOrder: {
      ...draft,
      pendingOrderIdempotencyKey: idempotencyKey,
    },
    pendingDeposit: null,
  };

  let confirmHtml = CUSTOMER_COPY.checkoutConfirm({
    productName: product.name,
    packageName: pkg.name,
    quantity: draft.quantity,
    unitPrice: pkg.price,
    totalAmount,
    balanceBefore: user.walletBalance,
    balanceAfter,
    customerInputs: maskedInputs,
  });

  if (product.fulfillmentMode === FulfillmentMode.AUTO_API && product.apiProviderConfig?.supportsNicknameCheck && deps.fulfillmentService) {
    const checkedField = sortedSchema.find((field) => /player|account|uid|id/i.test(`${field.key} ${field.label}`));
    if (checkedField && draft.customerInputs[checkedField.key]) {
      try {
        const nickname = await deps.fulfillmentService.checkProductNickname(product, draft.customerInputs);
        if (nickname.status === 'NOT_FOUND') {
          const stepIndex = sortedSchema.findIndex((field) => field.key === checkedField.key);
          draft.inputStepIndex = Math.max(0, stepIndex);
          delete draft.customerInputs[checkedField.key];
          ctx.session = { step: 'COLLECTING_INPUT', pendingOrder: draft, pendingDeposit: null };
          const prompt = buildInputPromptView({ product, pkg, quantity: 1, field: checkedField, stepIndex: draft.inputStepIndex, totalSteps: sortedSchema.length, errorNote: 'Player Not Found. Please check the ID and try again.' });
          await renderScreen(ctx, prompt.html, prompt.keyboard, { forceNewMessage });
          return;
        }
        if (nickname.status === 'FOUND') confirmHtml += `\n\n👤 <b>Nickname:</b> ${escapeHtml(nickname.nickname)}`;
        else confirmHtml += `\n\n⚠️ Nickname check unavailable right now — please double-check ID ${escapeHtml(draft.customerInputs[checkedField.key])} before confirming.`;
      } catch {
        confirmHtml += `\n\n⚠️ Nickname check unavailable right now — please double-check your player ID before confirming.`;
      }
    }
  }

  const keyboard = new InlineKeyboard()
    .text('Confirm Order', 'buy:confirm')
    .text('Cancel', 'buy:cancel');

  await renderScreen(ctx, confirmHtml, keyboard, { forceNewMessage });
}

function formatTxSign(amount: string): string {
  return amount.startsWith('-') ? amount : `+${amount}`;
}

function formatWalletHomeHtml(user: UserView, recent: WalletTxView[], total: number): string {
  const lines = [
    '💳 <b>My Wallet</b>',
    '',
    `💰 <b>Available Balance:</b> <code>${escapeHtml(user.walletBalance)} USDT</code>`,
    `📜 <b>Total Ledger Entries:</b> ${total}`,
  ];
  if (recent.length > 0) {
    lines.push('', '<b>Recent Activity:</b>');
    for (const tx of recent) {
      lines.push(
        `• <code>${escapeHtml(tx.txCode)}</code> | ${escapeHtml(tx.type)} | <code>${escapeHtml(formatTxSign(tx.amount))} USDT</code>`,
      );
    }
  }
  return lines.join('\n');
}

function formatWalletLedgerHtml(
  balance: string,
  items: WalletTxView[],
  page: number,
  totalPages: number,
): string {
  const lines = [
    `📜 <b>Wallet Ledger</b> (Page ${page}/${totalPages})`,
    `💳 <b>Balance:</b> <code>${escapeHtml(balance)} USDT</code>`,
    '',
  ];
  if (items.length === 0) {
    lines.push('<i>No wallet transactions yet.</i>');
    return lines.join('\n');
  }

  for (const tx of items) {
    lines.push(
      `• <code>${escapeHtml(tx.txCode)}</code> — <b>${escapeHtml(tx.type)}</b>`,
      `  Amount: <code>${escapeHtml(formatTxSign(tx.amount))} USDT</code> | After: <code>${escapeHtml(tx.balanceAfter)} USDT</code>`,
      `  <i>${escapeHtml(tx.note)}</i>`,
    );
  }
  return lines.join('\n');
}

function formatOrdersListHtml(
  items: CustomerOrderView[],
  page: number,
  totalPages: number,
  total: number,
): string {
  const lines = [`📦 <b>My Orders</b> (Page ${page}/${totalPages} • Total: ${total})`, ''];
  if (items.length === 0) {
    lines.push('<i>You have not placed any orders yet.</i>');
    return lines.join('\n');
  }
  for (let i = 0; i < items.length; i += 1) {
    const ord = items[i]!;
    const label = `${ord.productName ?? 'Product'} — ${ord.packageName ?? 'Package'}`;
    lines.push(
      `${i + 1}. <code>${escapeHtml(ord.orderCode)}</code> — ${escapeHtml(label)} (x${ord.quantity})`,
      `   Status: <b>${escapeHtml(ord.status)}</b> | Total: <code>${escapeHtml(ord.totalAmount)} USDT</code>`,
    );
  }
  return lines.join('\n');
}

function formatOrderDetailHtml(ord: CustomerOrderView): string {
  const lines = [
    '🧾 <b>Order Details</b>',
    '',
    `🔖 <b>Order:</b> <code>${escapeHtml(ord.orderCode)}</code>`,
    `📌 <b>Status:</b> <b>${escapeHtml(ord.status)}</b>`,
    `📦 <b>Product:</b> ${escapeHtml(ord.productName ?? 'Product')}`,
    `🏷 <b>Package:</b> ${escapeHtml(ord.packageName ?? 'Package')}`,
    `🔢 <b>Quantity:</b> ${ord.quantity}`,
    `💰 <b>Total Paid:</b> <code>${escapeHtml(ord.totalAmount)} USDT</code>`,
  ];

  if (compareUsdt(ord.refundedAmount, '0.0000') > 0) {
    lines.push(`↩️ <b>Refunded:</b> <code>${escapeHtml(ord.refundedAmount)} USDT</code>`);
  }
  if (ord.failureReason) {
    lines.push(`📝 <b>Note:</b> ${escapeHtml(ord.failureReason)}`);
  }

  const inputEntries = Object.entries(ord.customerInputsPlain ?? {});
  if (inputEntries.length > 0) {
    lines.push('', '<b>Submitted Inputs:</b>');
    for (const [key, val] of inputEntries) {
      lines.push(`• ${escapeHtml(key)}: <code>${escapeHtml(val)}</code>`);
    }
  }

  if (ord.deliveredItems.length > 0) {
    lines.push('', '<b>Delivered Items:</b>');
    for (let i = 0; i < ord.deliveredItems.length; i += 1) {
      const item = ord.deliveredItems[i]!;
      const escaped = escapeHtml(item);
      const formatted = item.includes('\n') ? `<pre>${escaped}</pre>` : `<code>${escaped}</code>`;
      lines.push(`${i + 1}. ${formatted}`);
    }
  }

  return lines.join('\n');
}

async function findUserOrderById(
  ordersService: OrdersService,
  userId: string,
  orderId: string,
): Promise<CustomerOrderView | null> {
  let page = 1;
  while (true) {
    const res = await ordersService.listByUser(userId, page, 50);
    const found = res.items.find((o) => o.id === orderId);
    if (found) {
      return found;
    }
    if (page * res.limit >= res.total || res.items.length === 0) {
      return null;
    }
    page += 1;
  }
}

async function showHomeScreen(
  ctx: CustomerBotContext,
  user: UserView,
  referredByApplied = false,
): Promise<void> {
  const html = CUSTOMER_COPY.welcome({
    firstName: user.firstName,
    balance: user.walletBalance,
    referralCode: user.referralCode,
    referredByApplied,
  });
  await renderScreen(ctx, html, homeMenuKeyboard());
}

async function showCatalogRoot(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }
  const allCategories = await deps.categoriesService.findAll();
  const rootCategories = allCategories.filter((c) => c.isActive && c.parentId === null);

  if (rootCategories.length === 0) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
    return;
  }

  const lines = [
    CUSTOMER_COPY.catalogRoot(user.walletBalance),
    '',
    ...rootCategories.map((c) =>
      formatCatalogListLine(
        renderCustomEmojiOnly(c.customEmojiId, c.fallbackEmoji),
        `<b>${escapeHtml(c.name)}</b>`,
      ),
    ),
  ];

  const keyboard = new InlineKeyboard()
    .text('Search Games', 'cat:search')
    .row();
  for (const cat of rootCategories) {
    keyboard
      .add(
        buildCatalogButton({
          text: cat.name,
          callbackData: `cat:${cat.id}:1`,
          customEmojiId: cat.customEmojiId,
          fallbackEmoji: cat.fallbackEmoji,
        }),
      )
      .row();
  }
  keyboard.text('Home', 'nav:home');

  await renderScreen(ctx, lines.join('\n'), keyboard);
}

async function showCategoryPage(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  categoryId: string,
  requestedPage: number,
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }
  const [allCategories, allProducts, allPackages] = await Promise.all([
    deps.categoriesService.findAll(),
    deps.productsService.findAll(),
    deps.packagesService.findAll(),
  ]);

  const activePackageCountByProduct = new Map<string, number>();
  for (const pkg of allPackages) {
    if (!pkg.isActive) continue;
    activePackageCountByProduct.set(
      pkg.productId,
      (activePackageCountByProduct.get(pkg.productId) ?? 0) + 1,
    );
  }

  const activeProductCountByCategory = new Map<string, number>();
  for (const prod of allProducts) {
    if (!prod.isActive) continue;
    activeProductCountByCategory.set(
      prod.categoryId,
      (activeProductCountByCategory.get(prod.categoryId) ?? 0) + 1,
    );
  }

  const category = allCategories.find((c) => c.id === categoryId && c.isActive);
  if (!category) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
    return;
  }

  const parentCategory = category.parentId
    ? allCategories.find((c) => c.id === category.parentId)
    : null;
  const subCategories: CategoryView[] = allCategories.filter(
    (c) => c.isActive && c.parentId === categoryId,
  );
  const activeProducts: ProductView[] = allProducts.filter(
    (p) => p.isActive && p.categoryId === categoryId,
  );

  type CatalogEntry =
    | { kind: 'category'; item: CategoryView }
    | { kind: 'product'; item: ProductView };

  const entries: CatalogEntry[] = [
    ...subCategories.map((item) => ({ kind: 'category' as const, item })),
    ...activeProducts.map((item) => ({ kind: 'product' as const, item })),
  ];

  const header = CUSTOMER_COPY.catalogCategory({
    emoji: renderCustomEmojiOnly(category.customEmojiId, category.fallbackEmoji),
    name: category.name,
    parentName: parentCategory?.name ?? null,
    hasChildren: subCategories.length > 0,
    onlySubCategories: subCategories.length > 0 && activeProducts.length === 0,
  });

  const backTarget = category.parentId ? `cat:${category.parentId}:1` : 'cat:root';
  if (entries.length === 0) {
    const emptyKb = new InlineKeyboard()
      .text('Back', backTarget)
      .text('Home', 'nav:home');
    await renderScreen(ctx, `${header}\n\n${CUSTOMER_COPY.catalogEmpty()}`, emptyKb);
    return;
  }

  const totalPages = Math.max(1, Math.ceil(entries.length / CATALOG_PAGE_SIZE));
  const safePage = Math.max(1, Math.min(totalPages, requestedPage));
  const pageEntries = entries.slice(
    (safePage - 1) * CATALOG_PAGE_SIZE,
    safePage * CATALOG_PAGE_SIZE,
  );

  const itemLines = pageEntries.map((entry) => {
    const tag = renderCustomEmojiOnly(entry.item.customEmojiId, entry.item.fallbackEmoji);
    if (entry.kind === 'category') {
      const variantCount = activeProductCountByCategory.get(entry.item.id) ?? 0;
      const suffix =
        variantCount > 0 ? ` <i>(${variantCount} variant${variantCount === 1 ? '' : 's'})</i>` : '';
      return formatCatalogListLine(tag, `<b>${escapeHtml(entry.item.name)}</b>${suffix}`);
    }
    const pkgCount = activePackageCountByProduct.get(entry.item.id) ?? 0;
    const countSuffix = pkgCount > 0 ? ` <i>(${pkgCount} pkg${pkgCount === 1 ? '' : 's'})</i>` : '';
    return formatCatalogListLine(tag, `<b>${escapeHtml(entry.item.name)}</b>${countSuffix}`);
  });

  const footer = totalPages > 1 ? `\n\n<i>Page ${safePage}/${totalPages}</i>` : '';
  const html = `${header}\n\n${itemLines.join('\n')}${footer}`;

  const keyboard = new InlineKeyboard()
    .text('Search Games', 'cat:search')
    .row();
  for (const entry of pageEntries) {
    const cb = entry.kind === 'category' ? `cat:${entry.item.id}:1` : `prod:${entry.item.id}`;
    keyboard
      .add(
        buildCatalogButton({
          text: entry.item.name,
          callbackData: cb,
          customEmojiId: entry.item.customEmojiId,
          fallbackEmoji: entry.item.fallbackEmoji,
        }),
      )
      .row();
  }
  if (totalPages > 1) {
    if (safePage > 1) {
      keyboard.text('Prev', `cat:${categoryId}:${safePage - 1}`);
    }
    if (safePage < totalPages) {
      keyboard.text('Next', `cat:${categoryId}:${safePage + 1}`);
    }
    keyboard.row();
  }
  keyboard.text('Back', backTarget).text('Home', 'nav:home');

  await renderScreen(ctx, html, keyboard);
}

async function showSearchPrompt(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  options?: { forceNewMessage?: boolean },
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) return;
  ctx.session = { ...createInitialCustomerSession(), step: 'SEARCHING_CATALOG' };
  await renderScreen(
    ctx,
    '🔍 <b>Search Games &amp; Products</b>\n\nType a game, gift card, or product name (for example: <code>PUBG</code>, <code>Free Fire</code>, <code>Apple</code>, <code>Steam</code>):',
    new InlineKeyboard().text('All Categories', 'cat:root').text('Home', 'nav:home'),
    options,
  );
}

async function handleCatalogSearchQuery(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  rawQuery: string,
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) return;
  const query = rawQuery.trim();
  if (query.length < 2) {
    await renderScreen(
      ctx,
      '⚠️ Please enter at least 2 characters to search.',
      new InlineKeyboard().text('All Categories', 'cat:root').text('Home', 'nav:home'),
      { forceNewMessage: true },
    );
    return;
  }

  const [allProducts, allCategories, allPackages] = await Promise.all([
    deps.productsService.findAll(),
    deps.categoriesService.findAll(),
    deps.packagesService.findAll(),
  ]);

  const catNameById = new Map(allCategories.map((c) => [c.id, c.name.toLowerCase()]));
  const pkgCountByProduct = new Map<string, number>();
  for (const pkg of allPackages) {
    if (!pkg.isActive) continue;
    pkgCountByProduct.set(pkg.productId, (pkgCountByProduct.get(pkg.productId) ?? 0) + 1);
  }

  const needle = query.toLowerCase();
  const matches = allProducts
    .filter((p) => {
      if (!p.isActive) return false;
      const catName = catNameById.get(p.categoryId) ?? '';
      return (
        p.name.toLowerCase().includes(needle) ||
        p.slug.toLowerCase().includes(needle) ||
        p.description.toLowerCase().includes(needle) ||
        catName.includes(needle)
      );
    })
    .slice(0, 12);

  resetSession(ctx);

  if (matches.length === 0) {
    await renderScreen(
      ctx,
      `🔍 No active products matched <code>${escapeHtml(query)}</code>.`,
      new InlineKeyboard()
        .text('Search Again', 'cat:search')
        .text('Discover Products', 'cat:root')
        .row()
        .text('Home', 'nav:home'),
      { forceNewMessage: true },
    );
    return;
  }

  const lines = [
    `🔍 <b>Search Results for "${escapeHtml(query)}"</b> (${matches.length} found)`,
    '',
    ...matches.map((p) => {
      const count = pkgCountByProduct.get(p.id) ?? 0;
      const tag = renderCustomEmojiOnly(p.customEmojiId, p.fallbackEmoji);
      return formatCatalogListLine(
        tag,
        `<b>${escapeHtml(p.name)}</b>${count > 0 ? ` (${count})` : ''}`,
      );
    }),
  ];

  const kb = new InlineKeyboard();
  for (const p of matches) {
    const count = pkgCountByProduct.get(p.id) ?? 0;
    kb.add(
      buildCatalogButton({
        text: count > 0 ? `${p.name} | (${count})` : p.name,
        callbackData: `prod:${p.id}`,
        customEmojiId: p.customEmojiId,
        fallbackEmoji: p.fallbackEmoji,
      }),
    ).row();
  }
  kb.text('Search Again', 'cat:search').text('Home', 'nav:home');
  await renderScreen(ctx, lines.join('\n'), kb, { forceNewMessage: true });
}

async function showNicknameCheckMenu(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  options?: { forceNewMessage?: boolean },
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) return;
  const products = (await deps.productsService.findAll()).filter(
    (p) =>
      p.isActive &&
      p.fulfillmentMode === FulfillmentMode.AUTO_API &&
      Boolean(p.apiProviderConfig?.supportsNicknameCheck),
  );

  if (products.length === 0 || !deps.fulfillmentService) {
    await renderScreen(
      ctx,
      '🔎 <b>Player Name Check</b>\n\nNo games currently have live nickname lookup enabled.',
      new InlineKeyboard().text('Discover Products', 'cat:root').text('Home', 'nav:home'),
      options,
    );
    return;
  }

  const kb = new InlineKeyboard();
  for (const p of products.slice(0, 12)) {
    kb.add(
      buildCatalogButton({
        text: p.name,
        callbackData: `nick:prod:${p.id}`,
        customEmojiId: p.customEmojiId,
        fallbackEmoji: p.fallbackEmoji,
      }),
    ).row();
  }
  kb.text('Home', 'nav:home');

  await renderScreen(
    ctx,
    '🔎 <b>Player Name Check</b>\n\nSelect a game to verify a Player ID before ordering:',
    kb,
    options,
  );
}

async function handleNicknameCheckInput(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  playerIdRaw: string,
): Promise<void> {
  const productId = ctx.session.pendingNicknameCheckProductId;
  resetSession(ctx);
  if (!productId || !deps.fulfillmentService) {
    await renderScreen(ctx, '⚠️ Nickname check session expired.', homeOnlyKeyboard(), {
      forceNewMessage: true,
    });
    return;
  }
  const product = (await deps.productsService.findAll()).find((p) => p.id === productId && p.isActive);
  if (!product) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard(), {
      forceNewMessage: true,
    });
    return;
  }

  const playerId = playerIdRaw.trim();
  const res = await deps.fulfillmentService.checkProductNickname(product, { player_id: playerId });
  const kb = new InlineKeyboard()
    .text(`Order ${product.name}`, `prod:${product.id}`)
    .row()
    .text('Check Another', 'nick:home')
    .text('Home', 'nav:home');

  if (res.status === 'FOUND') {
    await renderScreen(
      ctx,
      [
        '✅ <b>Player Verified</b>',
        '',
        `🎮 <b>Game:</b> ${escapeHtml(product.name)}`,
        `🆔 <b>Player ID:</b> <code>${escapeHtml(playerId)}</code>`,
        `👤 <b>Nickname:</b> <b>${escapeHtml(res.nickname)}</b>`,
      ].join('\n'),
      kb,
      { forceNewMessage: true },
    );
    return;
  }

  if (res.status === 'NOT_FOUND') {
    await renderScreen(
      ctx,
      `❌ <b>Player Not Found</b>\n\nNo account found for ID <code>${escapeHtml(playerId)}</code> on ${escapeHtml(product.name)}.`,
      new InlineKeyboard().text('Try Again', `nick:prod:${product.id}`).text('Home', 'nav:home'),
      { forceNewMessage: true },
    );
    return;
  }

  await renderScreen(
    ctx,
    `⚠️ Nickname check is temporarily unavailable for <b>${escapeHtml(product.name)}</b>. Please double-check ID <code>${escapeHtml(playerId)}</code> before ordering.`,
    kb,
    { forceNewMessage: true },
  );
}

async function showWalletHomeScreen(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  options?: { forceNewMessage?: boolean },
): Promise<void> {
  const txPage = await deps.walletService.listUserTransactions(user.id, { page: 1, limit: 3 });
  const kb = new InlineKeyboard()
    .text('Top Up Wallet', 'topup:home')
    .text('Ledger', 'wallet:ledger:1')
    .row()
    .text('Deposit History', 'wallet:deposits:1')
    .row()
    .text('Home', 'nav:home');
  await renderScreen(ctx, formatWalletHomeHtml(user, txPage.items, txPage.total), kb, options);
}

async function showOrdersPageScreen(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  requestedPage: number,
  options?: { forceNewMessage?: boolean },
): Promise<void> {
  const firstPass = await deps.ordersService.listByUser(user.id, requestedPage, ORDERS_PAGE_SIZE);
  const totalPages = Math.max(1, Math.ceil(firstPass.total / ORDERS_PAGE_SIZE));
  const safePage = Math.min(requestedPage, totalPages);
  const pageData =
    safePage === requestedPage
      ? firstPass
      : await deps.ordersService.listByUser(user.id, safePage, ORDERS_PAGE_SIZE);

  const keyboard = new InlineKeyboard();
  for (const ord of pageData.items) {
    keyboard.text(`${ord.orderCode} — ${ord.totalAmount} USDT`, `ord:${ord.id}`).row();
  }
  if (totalPages > 1) {
    if (safePage > 1) {
      keyboard.text('Prev', `orders:${safePage - 1}`);
    }
    if (safePage < totalPages) {
      keyboard.text('Next', `orders:${safePage + 1}`);
    }
    keyboard.row();
  }
  keyboard.text('Home', 'nav:home');

  await renderScreen(
    ctx,
    formatOrdersListHtml(pageData.items, safePage, totalPages, pageData.total),
    keyboard,
    options,
  );
}

async function showReferralHomeScreen(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  options?: { forceNewMessage?: boolean },
): Promise<void> {
  const detail = await deps.usersService.findById(user.id);
  const botUsername = ctx.me?.username;
  const qualifiedCount = detail.referralStats.qualifiedReferred ?? 0;
  const currentTier = getReferralTier(qualifiedCount);
  const tierLines = REFERRAL_TIERS.map(
    (t) =>
      `${t.emoji} <b>Tier ${t.tier} – ${escapeHtml(t.name)}</b> | ${escapeHtml(t.rangeLabel)} | <b>${t.ratePct}% Commission</b>`,
  );

  const lines = [
    '🤝 <b>DS DUKAN – Referral Rewards Program</b>',
    '',
    'Invite Friends. Earn Rewards. Grow Together!',
    '',
    'Earn exclusive rewards by inviting friends to DS DUKAN. The more successful users you refer, the higher your rewards!',
    '',
    '🎁 <b>Your Referral Information</b>',
    '',
    `<b>Referral Code:</b> <code>${escapeHtml(detail.referralCode)}</code>`,
  ];
  if (botUsername) {
    lines.push(
      '',
      '<b>Invite Link:</b>',
      `<code>https://t.me/${escapeHtml(botUsername)}?start=ref_${escapeHtml(detail.referralCode)}</code>`,
    );
  }
  lines.push(
    '',
    `<b>Total Referred Users:</b> ${detail.referralStats.totalReferred}`,
    `<b>Successful Referrals:</b> ${qualifiedCount}`,
    `<b>Current Tier:</b> ${currentTier.emoji} Tier ${currentTier.tier} – ${escapeHtml(currentTier.name)} (${currentTier.ratePct}% Profit Commission)`,
    `<b>Total Rewards Earned:</b> <code>${escapeHtml(detail.referralStats.totalEarned)} USDT</code>`,
    '',
    '🏆 <b>Referral Tier System</b>',
    '',
    'Unlock higher rewards as your successful referral count increases!',
    '',
    ...tierLines,
    '',
    '💰 <b>How It Works</b>',
    '',
    '• Share your unique referral link with friends.',
    '• Friends must register using your referral link.',
    '• Earn tiered rewards from order profit when your referred users complete eligible orders.',
    '• Reach higher successful referral milestones to unlock better rewards.',
    '',
    '🚀 <b>Start Inviting Today &amp; Turn Your Network Into Rewards!</b>',
    '',
    'Thank you for being a part of DS DUKAN.',
  );

  await renderScreen(ctx, lines.join('\n'), homeOnlyKeyboard(), options);
}

async function showProductDetail(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  productId: string,
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }
  const [allCategories, allProducts, productPackages] = await Promise.all([
    deps.categoriesService.findAll(),
    deps.productsService.findAll(),
    deps.packagesService.findAll(productId),
  ]);

  const product = allProducts.find((p) => p.id === productId && p.isActive);
  if (!product) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
    return;
  }

  const category = allCategories.find((c) => c.id === product.categoryId);
  const activePackages = productPackages.filter((pkg) => pkg.isActive);
  const header = CUSTOMER_COPY.productDetail({
    emoji: renderCustomEmojiOnly(product.customEmojiId, product.fallbackEmoji),
    name: product.name,
    categoryName: category?.name ?? null,
    description: product.description,
    fulfillmentMode: product.fulfillmentMode,
  });

  const pkgLines =
    activePackages.length > 0
      ? activePackages.map((pkg) => {
          const tag = renderCustomEmojiOnly(pkg.customEmojiId, pkg.fallbackEmoji);
          const stockInfo =
            product.fulfillmentMode === FulfillmentMode.AUTO_STOCK
              ? ` (Stock: ${pkg.stockCountCached})`
              : '';
          return formatCatalogListLine(
            tag,
            `<b>${escapeHtml(pkg.name)}</b> — <code>${escapeHtml(pkg.price)} USDT</code>${stockInfo}`,
          );
        })
      : ['<i>No packages available right now.</i>'];

  const keyboard = new InlineKeyboard();
  for (const pkg of activePackages) {
    keyboard
      .add(
        buildCatalogButton({
          text: `${pkg.name} — ${pkg.price} USDT`,
          callbackData: `pkg:${pkg.id}`,
          customEmojiId: pkg.customEmojiId,
          fallbackEmoji: pkg.fallbackEmoji,
        }),
      )
      .row();
  }
  keyboard.text('Back', `cat:${product.categoryId}:1`).text('Home', 'nav:home');

  await renderScreen(ctx, `${header}\n\n${pkgLines.join('\n')}`, keyboard);
}

async function showPackageDetail(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  packageId: string,
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }
  if (!(await guardCanOrder(ctx, user))) {
    return;
  }

  const [allPackages, allProducts] = await Promise.all([
    deps.packagesService.findAll(),
    deps.productsService.findAll(),
  ]);
  const pkg = allPackages.find((p) => p.id === packageId && p.isActive);
  if (!pkg) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
    return;
  }
  const product = allProducts.find((p) => p.id === pkg.productId && p.isActive);
  if (!product) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
    return;
  }

  const isAutoStock = product.fulfillmentMode === FulfillmentMode.AUTO_STOCK;
  const maxAllowed = isAutoStock
    ? Math.min(pkg.maxQuantity, pkg.stockCountCached)
    : Math.min(pkg.maxQuantity, 1);

  const detailHtml = CUSTOMER_COPY.packageDetail({
    emoji: renderCustomEmojiOnly(pkg.customEmojiId, pkg.fallbackEmoji),
    productName: product.name,
    packageName: pkg.name,
    price: pkg.price,
    minQuantity: pkg.minQuantity,
    maxQuantity: isAutoStock ? Math.max(pkg.minQuantity, maxAllowed) : 1,
    stockCount: isAutoStock ? pkg.stockCountCached : undefined,
    regionLabel: pkg.regionLabel,
  });

  const keyboard = new InlineKeyboard();

  if (!isAutoStock) {
    if (pkg.minQuantity <= 1 && pkg.maxQuantity >= 1) keyboard.text('1x', `qty:${pkg.id}:1`).row();
    keyboard.text('Back', `prod:${product.id}`).text('Home', 'nav:home');
    await renderScreen(ctx, `${detailHtml}\n\nSelect quantity:`, keyboard);
    return;
  }

  if (pkg.stockCountCached < pkg.minQuantity) {
    keyboard.text('Back', `prod:${product.id}`).text('Home', 'nav:home');
    await renderScreen(ctx, `${detailHtml}\n\n❌ <b>Out of Stock</b>`, keyboard);
    return;
  }

  const qtyOptions = buildQuantityOptions(pkg.minQuantity, maxAllowed);
  for (let i = 0; i < qtyOptions.length; i += 1) {
    const qty = qtyOptions[i]!;
    keyboard.text(`${qty}x`, `qty:${pkg.id}:${qty}`);
    if (i % 4 === 3 || i === qtyOptions.length - 1) {
      keyboard.row();
    }
  }
  keyboard.text('Back', `prod:${product.id}`).text('Home', 'nav:home');

  await renderScreen(ctx, `${detailHtml}\n\nSelect quantity:`, keyboard);
}

async function handleQuantitySelection(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  packageId: string,
  requestedQuantity: number,
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }
  if (!(await guardCanOrder(ctx, user))) {
    return;
  }

  const [allPackages, allProducts] = await Promise.all([
    deps.packagesService.findAll(),
    deps.productsService.findAll(),
  ]);
  const pkg = allPackages.find((p) => p.id === packageId && p.isActive);
  if (!pkg) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
    return;
  }
  const product = allProducts.find((p) => p.id === pkg.productId && p.isActive);
  if (!product) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
    return;
  }

  const isAutoStock = product.fulfillmentMode === FulfillmentMode.AUTO_STOCK;
  if (!isAutoStock && (pkg.minQuantity > 1 || pkg.maxQuantity < 1)) {
    await renderScreen(ctx, '⚠️ This one-unit fulfillment product must allow quantity 1.', homeOnlyKeyboard());
    return;
  }
  const availableCount = pkg.stockCountCached;
  if (isAutoStock && availableCount < pkg.minQuantity) {
    resetSession(ctx);
    const kb = new InlineKeyboard().text('⬅️ Back', `prod:${product.id}`).text('🏠 Home', 'nav:home');
    await renderScreen(ctx, '❌ <b>Out of Stock</b>\n\nPlease check back soon.', kb);
    return;
  }

  const maxAllowed = isAutoStock ? Math.min(pkg.maxQuantity, availableCount) : 1;
  const quantity = isAutoStock ? Math.max(pkg.minQuantity, Math.min(maxAllowed, requestedQuantity)) : 1;

  const totalAmount = multiplyUsdt(pkg.price, quantity);
  if (compareUsdt(user.walletBalance, totalAmount) < 0) {
    resetSession(ctx);
    const shortfallAmount = subUsdt(totalAmount, user.walletBalance);
    await renderScreen(
      ctx,
      CUSTOMER_COPY.shortfall({
        requiredAmount: totalAmount,
        currentBalance: user.walletBalance,
        shortfallAmount,
      }),
      shortfallKeyboard(pkg.id),
    );
    return;
  }

  const sortedSchema = getSortedInputSchema(product);
  const draft: PendingOrderDraft = {
    packageId: pkg.id,
    productId: product.id,
    quantity,
    inputStepIndex: 0,
    customerInputs: {},
  };

  if (sortedSchema.length === 0) {
    await enterConfirmationStep(ctx, deps, user, product, pkg, draft);
    return;
  }

  ctx.session = {
    step: 'COLLECTING_INPUT',
    pendingOrder: draft,
    pendingDeposit: null,
  };

  const firstField = sortedSchema[0]!;
  const prompt = buildInputPromptView({
    product,
    pkg,
    quantity,
    field: firstField,
    stepIndex: 0,
    totalSteps: sortedSchema.length,
  });
  await renderScreen(ctx, prompt.html, prompt.keyboard);
}

async function advanceInputStep(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  rawValue: string,
  options?: { skip?: boolean; forceNewMessage?: boolean },
): Promise<void> {
  const draft = ctx.session.pendingOrder;
  if (ctx.session.step !== 'COLLECTING_INPUT' || !draft) {
    return;
  }

  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }
  if (!(await guardCanOrder(ctx, user))) {
    return;
  }

  const [allPackages, allProducts] = await Promise.all([
    deps.packagesService.findAll(),
    deps.productsService.findAll(),
  ]);
  const pkg = allPackages.find((p) => p.id === draft.packageId && p.isActive);
  const product = allProducts.find((p) => p.id === draft.productId && p.isActive);
  if (!pkg || !product) {
    resetSession(ctx);
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard(), {
      forceNewMessage: options?.forceNewMessage,
    });
    return;
  }

  const sortedSchema = getSortedInputSchema(product);
  const field = sortedSchema[draft.inputStepIndex];
  if (!field) {
    await enterConfirmationStep(ctx, deps, user, product, pkg, draft, options?.forceNewMessage);
    return;
  }

  if (options?.skip && !field.required) {
    draft.inputStepIndex += 1;
  } else {
    const validated = validateInputField(field, rawValue);
    if (!validated.ok) {
      const prompt = buildInputPromptView({
        product,
        pkg,
        quantity: draft.quantity,
        field,
        stepIndex: draft.inputStepIndex,
        totalSteps: sortedSchema.length,
        errorNote: validated.error,
      });
      await renderScreen(ctx, prompt.html, prompt.keyboard, {
        forceNewMessage: options?.forceNewMessage,
      });
      return;
    }
    if (validated.value.length > 0) {
      draft.customerInputs[field.key] = validated.value;
    }
    draft.inputStepIndex += 1;
  }

  if (draft.inputStepIndex >= sortedSchema.length) {
    await enterConfirmationStep(ctx, deps, user, product, pkg, draft, options?.forceNewMessage);
    return;
  }

  const nextField = sortedSchema[draft.inputStepIndex]!;
  const nextPrompt = buildInputPromptView({
    product,
    pkg,
    quantity: draft.quantity,
    field: nextField,
    stepIndex: draft.inputStepIndex,
    totalSteps: sortedSchema.length,
  });
  await renderScreen(ctx, nextPrompt.html, nextPrompt.keyboard, {
    forceNewMessage: options?.forceNewMessage,
  });
}

async function handleBuyConfirm(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
): Promise<void> {
  const draft = ctx.session.pendingOrder;
  if (ctx.session.step !== 'CONFIRMING_ORDER' || !draft) {
    await renderScreen(
      ctx,
      '⚠️ <b>No active checkout found.</b>\n\nPlease select a product from the store.',
      new InlineKeyboard().text('Discover Products', 'cat:root').text('Home', 'nav:home'),
    );
    return;
  }

  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }
  if (!(await guardCanOrder(ctx, user))) {
    return;
  }

  const idempotencyKey =
    draft.pendingOrderIdempotencyKey ?? `tg_${user.id}_${randomBytes(12).toString('hex')}`;

  try {
    const result = await deps.ordersService.createOrder({
      userId: user.id,
      dto: {
        packageId: draft.packageId,
        quantity: draft.quantity,
        customerInputs: draft.customerInputs,
        idempotencyKey,
      },
      notifyCustomerReceipt: false,
    });

    resetSession(ctx);

    if (result.duplicateReplay) {
      await renderScreen(
        ctx,
        `✅ <b>Order ${escapeHtml(result.order.orderCode)} already completed.</b>`,
        new InlineKeyboard().text('My Orders', 'orders:1').text('Home', 'nav:home'),
      );
      return;
    }

    if (result.order.status === OrderStatus.PROCESSING_API || result.order.status === OrderStatus.QUEUED_MANUAL) {
      const product = (await deps.productsService.findAll()).find((item) => item.id === draft.productId);
      const pkg = (await deps.packagesService.findAll()).find((item) => item.id === draft.packageId);
      const html = result.order.status === OrderStatus.PROCESSING_API
        ? CUSTOMER_COPY.orderProcessing({ orderCode: result.order.orderCode, productName: product?.name ?? 'Product', packageName: pkg?.name ?? 'Package' })
        : CUSTOMER_COPY.orderQueuedManual({ orderCode: result.order.orderCode, productName: product?.name ?? 'Product', packageName: pkg?.name ?? 'Package' });
      await renderScreen(ctx, html, new InlineKeyboard().text('My Orders', 'orders:1').text('Home', 'nav:home'));
      return;
    }

    await renderScreen(
      ctx,
      `✅ <b>Order ${escapeHtml(result.order.orderCode)} Confirmed</b>`,
    );

    const receiptHtml = CUSTOMER_COPY.orderReceiptDelivered({
      orderCode: result.order.orderCode,
      productName: result.order.productName ?? 'Product',
      packageName: result.order.packageName ?? 'Package',
      quantity: result.order.quantity,
      totalAmount: result.order.totalAmount,
      deliveredItems: result.deliveredItems,
    });
    const receiptKb = new InlineKeyboard()
      .text('My Orders', 'orders:1')
      .text('Home', 'nav:home');
    await renderScreen(ctx, receiptHtml, receiptKb, { forceNewMessage: true });
  } catch (err: unknown) {
    if (err instanceof ServiceUnavailableException) {
      await renderScreen(ctx, CUSTOMER_COPY.maintenance(err.message), homeOnlyKeyboard());
      return;
    }
    if (err instanceof ForbiddenException) {
      resetSession(ctx);
      await renderScreen(ctx, CUSTOMER_COPY.restricted(user.restrictionReason), homeOnlyKeyboard());
      return;
    }

    resetSession(ctx);

    if (err instanceof BadRequestException && /insufficient wallet balance/i.test(err.message)) {
      const freshUser = (await deps.usersService.findByTelegramId(user.telegramId)) ?? user;
      const pkgs = await deps.packagesService.findAll();
      const pkg = pkgs.find((p) => p.id === draft.packageId);
      if (pkg) {
        const requiredAmount = multiplyUsdt(pkg.price, draft.quantity);
        const shortfallAmount = subUsdt(requiredAmount, freshUser.walletBalance);
        await renderScreen(
          ctx,
          CUSTOMER_COPY.shortfall({
            requiredAmount,
            currentBalance: freshUser.walletBalance,
            shortfallAmount,
          }),
          shortfallKeyboard(pkg.id),
        );
        return;
      }
    }

    if (err instanceof ConflictException) {
      await renderScreen(
        ctx,
        '❌ <b>Stock changed during checkout.</b>\n\nPlease check availability and try again.',
        new InlineKeyboard().text('Discover Products', 'cat:root').text('Home', 'nav:home'),
      );
      return;
    }

    if (err instanceof BadRequestException || err instanceof NotFoundException) {
      await renderScreen(ctx, `⚠️ ${escapeHtml(err.message)}`, homeOnlyKeyboard());
      return;
    }

    throw err;
  }
}

function formatDepositMethodName(method: DepositMethod): string {
  switch (method) {
    case DepositMethod.BINANCE_PAY_RO:
      return 'Binance Pay';
    case DepositMethod.BYBIT_PAY_RO:
      return 'Bybit Pay';
    case DepositMethod.BEP20_USDT:
      return 'BEP-20 (BSC USDT)';
    default:
      return method;
  }
}

function depositStatusEmoji(status: DepositStatus): string {
  switch (status) {
    case DepositStatus.PENDING:
      return '⏳';
    case DepositStatus.CONFIRMING:
      return '🔄';
    case DepositStatus.VERIFIED_CREDITED:
      return '✅';
    case DepositStatus.EXCEPTION:
      return '⚠️';
    case DepositStatus.EXPIRED:
      return '⌛';
    default:
      return '•';
  }
}

function pendingDepositResumeButton(
  dep: DepositView,
): { label: string; callbackData: string } | null {
  if (
    dep.method === DepositMethod.BINANCE_PAY_RO &&
    dep.status === DepositStatus.EXPIRED &&
    !dep.reconciledByStaffId
  ) {
    return {
      label: `Verify ${dep.depositCode}`,
      callbackData: `topup:binance:fallback:${dep.id}`,
    };
  }
  if (dep.status !== DepositStatus.PENDING) {
    return null;
  }
  switch (dep.method) {
    case DepositMethod.BINANCE_PAY_RO:
      return {
        label: `Verify ${dep.depositCode}`,
        callbackData: `topup:binance:fallback:${dep.id}`,
      };
    case DepositMethod.BYBIT_PAY_RO:
      return {
        label: `Submit TxID (${dep.depositCode})`,
        callbackData: `topup:bybit:submit:${dep.id}`,
      };
    case DepositMethod.BEP20_USDT:
      return {
        label: `Submit TxHash (${dep.depositCode})`,
        callbackData: `topup:bep20:submit:${dep.id}`,
      };
    default:
      return null;
  }
}

function formatDepositHistoryHtml(
  items: DepositView[],
  page: number,
  totalPages: number,
  total: number,
): string {
  const lines = [`📜 <b>Deposit History</b> (Page ${page}/${totalPages} • Total: ${total})`, ''];
  if (items.length === 0) {
    lines.push('<i>No deposits found yet.</i>');
    return lines.join('\n');
  }

  for (const dep of items) {
    const badge = depositStatusEmoji(dep.status);
    const methodLabel = formatDepositMethodName(dep.method);
    const amountLine =
      dep.status === DepositStatus.EXCEPTION
        ? `Observed: <code>${escapeHtml(dep.observedAmount ?? '0.0000')} USDT</code>`
        : `Credited: <code>${escapeHtml(dep.creditedAmount)} USDT</code>`;

    lines.push(
      `${badge} <code>${escapeHtml(dep.depositCode)}</code> — <b>${escapeHtml(methodLabel)}</b> (${escapeHtml(dep.status)})`,
      `   ${amountLine}`,
    );
    if (dep.status === DepositStatus.CONFIRMING && dep.confirmations !== null) {
      lines.push(`   Confirmations: ${dep.confirmations}/${BSC_MIN_CONFIRMATIONS}`);
    }
    if (dep.status === DepositStatus.EXCEPTION && dep.exceptionCode) {
      lines.push(`   Exception: <code>${escapeHtml(dep.exceptionCode)}</code>`);
    }
  }
  return lines.join('\n');
}

function topupCancelKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text('Cancel', 'topup:cancel');
}

function isAlreadyClaimedConflict(err: ConflictException): boolean {
  const resp = err.getResponse();
  if (
    typeof resp === 'object' &&
    resp !== null &&
    'code' in resp &&
    (resp as { code?: unknown }).code === 'ALREADY_CLAIMED'
  ) {
    return true;
  }
  return /already been claimed/i.test(err.message);
}

async function handlePaymentsError(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  err: unknown,
  options?: { retryCallback?: string; retryLabel?: string; forceNewMessage?: boolean },
): Promise<void> {
  if (err instanceof ServiceUnavailableException) {
    const settings = await deps.settingsService.getFreshSettings();
    if (settings.maintenanceMode) {
      resetSession(ctx);
      await renderScreen(
        ctx,
        CUSTOMER_COPY.maintenance(settings.maintenanceMessage),
        homeOnlyKeyboard(),
        { forceNewMessage: options?.forceNewMessage },
      );
      return;
    }
    resetSession(ctx);
    await renderScreen(
      ctx,
      `⚠️ ${escapeHtml(err.message)}`,
      new InlineKeyboard().text('Top Up Wallet', 'topup:home').text('Home', 'nav:home'),
      { forceNewMessage: options?.forceNewMessage },
    );
    return;
  }

  if (err instanceof ForbiddenException) {
    resetSession(ctx);
    await renderScreen(ctx, CUSTOMER_COPY.restricted(user.restrictionReason), homeOnlyKeyboard(), {
      forceNewMessage: options?.forceNewMessage,
    });
    return;
  }

  if (err instanceof ConflictException) {
    resetSession(ctx);
    const msg = isAlreadyClaimedConflict(err)
      ? '⚠️ <b>This transaction has already been claimed.</b>'
      : `⚠️ ${escapeHtml(err.message)}`;
    const kb = new InlineKeyboard();
    if (options?.retryCallback && options.retryLabel) {
      kb.text(options.retryLabel, options.retryCallback).row();
    }
    kb.text('Deposit History', 'wallet:deposits:1')
      .text('Top Up Wallet', 'topup:home')
      .row()
      .text('Home', 'nav:home');
    await renderScreen(ctx, msg, kb, { forceNewMessage: options?.forceNewMessage });
    return;
  }

  if (err instanceof BadRequestException || err instanceof NotFoundException) {
    resetSession(ctx);
    const kb = new InlineKeyboard()
      .text('Top Up Wallet', 'topup:home')
      .text('Home', 'nav:home');
    await renderScreen(ctx, `⚠️ ${escapeHtml(err.message)}`, kb, {
      forceNewMessage: options?.forceNewMessage,
    });
    return;
  }

  throw err;
}

async function showTopupHome(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
): Promise<void> {
  if (!(await guardCanDeposit(ctx, user))) {
    return;
  }
  const settings = await guardStoreOpen(ctx, deps);
  if (!settings) {
    return;
  }

  const hasBinance = settings.binancePayId.trim().length > 0;
  const hasBybit = settings.bybitUid.trim().length > 0;
  const hasBep20 = settings.bep20ReceivingAddress.trim().length > 0;

  const lines = [
    '💳 <b>Top Up Wallet</b>',
    '',
    `💰 <b>Current Balance:</b> <code>${escapeHtml(user.walletBalance)} USDT</code>`,
    `📉 <b>Minimum Deposit:</b> <code>${escapeHtml(settings.minDepositUsdt)} USDT</code>`,
    '',
  ];

  const kb = new InlineKeyboard();
  if (!hasBinance && !hasBybit && !hasBep20) {
    lines.push('⚠️ <i>No deposit gateways are currently configured. Please check back soon.</i>');
  } else {
    lines.push('Select a deposit method below:');
    if (hasBinance) {
      kb.text('Binance Pay', `topup:method:${DepositMethod.BINANCE_PAY_RO}`).row();
    }
    if (hasBybit) {
      kb.text('Bybit Pay', `topup:method:${DepositMethod.BYBIT_PAY_RO}`).row();
    }
    if (hasBep20) {
      kb.text('BEP-20 (BSC USDT)', `topup:method:${DepositMethod.BEP20_USDT}`).row();
    }
  }
  kb.text('Deposit History', 'wallet:deposits:1')
    .text('Wallet', 'wallet:home')
    .row()
    .text('Home', 'nav:home');

  await renderScreen(ctx, lines.join('\n'), kb);
}

async function handleTopupMethodSelection(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  method: DepositMethod,
): Promise<void> {
  if (!(await guardCanDeposit(ctx, user))) {
    return;
  }
  const settings = await guardStoreOpen(ctx, deps);
  if (!settings) {
    return;
  }

  const binancePayId = settings.binancePayId.trim();
  const bybitUid = settings.bybitUid.trim();
  const bep20Address = settings.bep20ReceivingAddress.trim();

  if (
    (method === DepositMethod.BINANCE_PAY_RO && !binancePayId) ||
    (method === DepositMethod.BYBIT_PAY_RO && !bybitUid) ||
    (method === DepositMethod.BEP20_USDT && !bep20Address)
  ) {
    await renderScreen(
      ctx,
      '⚠️ This deposit method is not currently configured.',
      new InlineKeyboard().text('Top Up Wallet', 'topup:home').text('Home', 'nav:home'),
    );
    return;
  }

  let deposit: DepositView;
  try {
    deposit = await deps.paymentsService.createDepositIntent({
      userId: user.id,
      method,
    });
  } catch (err: unknown) {
    await handlePaymentsError(ctx, deps, user, err);
    return;
  }

  if (method === DepositMethod.BINANCE_PAY_RO) {
    const graceMins = settings.binanceNoteGraceMinutes;
    const graceLabel = graceMins % 60 === 0 ? `${graceMins / 60}h` : `${graceMins} min`;
    const html = [
      '🟡 <b>Binance Pay Deposit</b>',
      '',
      `🔖 <b>Deposit Code:</b> <code>${escapeHtml(deposit.depositCode)}</code>`,
      `🆔 <b>Binance Pay ID:</b> <code>${escapeHtml(binancePayId)}</code>`,
      `📝 <b>Required Payment Note:</b> <code>${escapeHtml(deposit.depositCode)}</code>`,
      `📉 <b>Minimum Deposit:</b> <code>${escapeHtml(settings.minDepositUsdt)} USDT</code>`,
      '',
      `⏱ <b>Auto-Verification Window (${escapeHtml(graceLabel)}):</b> Include <code>${escapeHtml(deposit.depositCode)}</code> in the Binance Pay transfer note so our system credits you automatically.`,
      '',
      'Forgot to add the note or want instant lookup? Tap <b>🔎 Verify by Order ID</b> below.',
    ].join('\n');

    const kb = new InlineKeyboard()
      .text('Verify by Order ID', `topup:binance:fallback:${deposit.id}`)
      .row()
      .text('Deposit History', 'wallet:deposits:1')
      .text('Methods', 'topup:home')
      .row()
      .text('Home', 'nav:home');
    await renderScreen(ctx, html, kb);
    return;
  }

  if (method === DepositMethod.BYBIT_PAY_RO) {
    const html = [
      '🟠 <b>Bybit Pay Deposit</b>',
      '',
      `🔖 <b>Deposit Code:</b> <code>${escapeHtml(deposit.depositCode)}</code>`,
      `🆔 <b>Bybit UID:</b> <code>${escapeHtml(bybitUid)}</code>`,
      '💵 <b>Asset:</b> <code>USDT</code> (Internal Transfer)',
      `📉 <b>Minimum Deposit:</b> <code>${escapeHtml(settings.minDepositUsdt)} USDT</code>`,
      `⏱ <b>Lookback Window:</b> Transfers within the last <b>${settings.depositLookbackHours}h</b> are eligible.`,
      '',
      "Send an internal USDT transfer to the Bybit UID above, then tap <b>✅ I've Sent — Submit TxID</b>.",
    ].join('\n');

    const kb = new InlineKeyboard()
      .text("I've Sent — Submit TxID", `topup:bybit:submit:${deposit.id}`)
      .row()
      .text('Deposit History', 'wallet:deposits:1')
      .text('Methods', 'topup:home')
      .row()
      .text('Home', 'nav:home');
    await renderScreen(ctx, html, kb);
    return;
  }

  const html = [
    '⛓ <b>BEP-20 USDT Deposit</b>',
    '',
    `🔖 <b>Deposit Code:</b> <code>${escapeHtml(deposit.depositCode)}</code>`,
    '🌐 <b>Network:</b> <b>BSC (BEP-20)</b>',
    '💵 <b>Token:</b> <b>USDT</b>',
    `📬 <b>Receiving Address:</b> <code>${escapeHtml(bep20Address)}</code>`,
    `📉 <b>Minimum Deposit:</b> <code>${escapeHtml(settings.minDepositUsdt)} USDT</code>`,
    `🛡 <b>Confirmations Required:</b> <b>${BSC_MIN_CONFIRMATIONS}</b> confirmations`,
    '',
    '⚠️ Send only <b>USDT</b> on <b>BSC (BEP-20)</b>. After sending, tap <b>🔗 Submit TxHash</b>.',
  ].join('\n');

  const kb = new InlineKeyboard()
    .text('Submit TxHash', `topup:bep20:submit:${deposit.id}`)
    .row()
    .text('Deposit History', 'wallet:deposits:1')
    .text('Methods', 'topup:home')
    .row()
    .text('Home', 'nav:home');
  await renderScreen(ctx, html, kb);
}

async function renderVerificationOutcome(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  result: DepositVerificationResult,
  retryInfo: { callbackData: string; label: string },
): Promise<void> {
  resetSession(ctx);
  const dep = result.deposit;

  if (result.outcome === 'CREDITED' && dep) {
    const balanceAfter =
      result.balanceAfter ?? (await deps.usersService.findById(user.id)).walletBalance;
    const html = [
      '✅ <b>Wallet Deposit Credited</b>',
      '',
      `🔖 <b>Deposit:</b> <code>${escapeHtml(dep.depositCode)}</code>`,
      `💳 <b>Method:</b> ${escapeHtml(formatDepositMethodName(dep.method))}`,
      `💵 <b>Credited:</b> <code>+${escapeHtml(dep.creditedAmount)} USDT</code>`,
      `💰 <b>Current Balance:</b> <code>${escapeHtml(balanceAfter)} USDT</code>`,
    ].join('\n');
    const kb = new InlineKeyboard()
      .text('Wallet', 'wallet:home')
      .text('Deposit History', 'wallet:deposits:1')
      .row()
      .text('Home', 'nav:home');
    await renderScreen(ctx, html, kb, { forceNewMessage: true });
    return;
  }

  if (result.outcome === 'EXCEPTION' && dep) {
    const lines = [
      '⚠️ <b>Deposit Needs Manual Review</b>',
      '',
      `🔖 <b>Deposit:</b> <code>${escapeHtml(dep.depositCode)}</code>`,
      `💳 <b>Method:</b> ${escapeHtml(formatDepositMethodName(dep.method))}`,
    ];
    if (dep.exceptionCode) {
      lines.push(`🏷 <b>Code:</b> <code>${escapeHtml(dep.exceptionCode)}</code>`);
    }
    if (dep.observedAmount) {
      lines.push(`💵 <b>Observed Amount:</b> <code>${escapeHtml(dep.observedAmount)} USDT</code>`);
    }
    if (result.message) {
      lines.push(`📝 <b>Details:</b> ${escapeHtml(result.message)}`);
    }
    const kb = new InlineKeyboard()
      .text('Deposit History', 'wallet:deposits:1')
      .text('Home', 'nav:home');
    await renderScreen(ctx, lines.join('\n'), kb, { forceNewMessage: true });
    return;
  }

  const title =
    result.outcome === 'PROCESSING'
      ? '⏳ <b>Transfer Still Processing</b>'
      : result.outcome === 'NOT_FOUND'
        ? '🔎 <b>Transfer Not Found Yet</b>'
        : '⚠️ <b>Deposit Verification Update</b>';
  const detail = result.message ? escapeHtml(result.message) : 'Please try again shortly.';
  const kb = new InlineKeyboard();
  if (result.outcome === 'NOT_FOUND' || result.outcome === 'PROCESSING') {
    kb.text(retryInfo.label, retryInfo.callbackData).row();
  }
  kb.text('Deposit History', 'wallet:deposits:1').text('Home', 'nav:home');
  await renderScreen(ctx, `${title}\n\n${detail}`, kb, { forceNewMessage: true });
}

async function handleTopupTextInput(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  rawText: string,
): Promise<void> {
  const draft = ctx.session.pendingDeposit;
  if (!draft) {
    resetSession(ctx);
    return;
  }

  if (!(await guardCanDeposit(ctx, user))) {
    return;
  }
  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }

  const step = ctx.session.step;

  if (step === 'TOPUP_BINANCE_ORDER_ID') {
    const parsedOrder = verifyBinanceFallbackSchema.shape.orderId.safeParse(rawText);
    if (!parsedOrder.success) {
      await renderScreen(
        ctx,
        '⚠️ Please enter a valid Binance Pay <b>Order ID</b> (1–128 characters):',
        topupCancelKeyboard(),
        { forceNewMessage: true },
      );
      return;
    }

    const updatedDraft: PendingDepositDraft = {
      ...draft,
      orderId: parsedOrder.data,
    };
    ctx.session = {
      step: 'TOPUP_BINANCE_SENDER_ID',
      pendingOrder: null,
      pendingDeposit: updatedDraft,
    };
    await renderScreen(
      ctx,
      [
        '🟡 <b>Binance Pay Verification (2/2)</b>',
        '',
        `🧾 <b>Order ID:</b> <code>${escapeHtml(parsedOrder.data)}</code>`,
        '',
        'Now please enter your <b>Sender Binance ID</b>:',
      ].join('\n'),
      topupCancelKeyboard(),
      { forceNewMessage: true },
    );
    return;
  }

  if (step === 'TOPUP_BINANCE_SENDER_ID') {
    const parsed = verifyBinanceFallbackSchema.safeParse({
      depositId: draft.depositId,
      orderId: draft.orderId ?? '',
      senderBinanceId: rawText,
    });
    if (!parsed.success) {
      await renderScreen(
        ctx,
        '⚠️ Please enter a valid <b>Sender Binance ID</b> (1–128 characters):',
        topupCancelKeyboard(),
        { forceNewMessage: true },
      );
      return;
    }

    try {
      const result = await deps.paymentsService.verifyBinanceFallback({
        userId: user.id,
        depositId: draft.depositId,
        orderId: parsed.data.orderId,
        senderBinanceId: parsed.data.senderBinanceId,
      });
      await renderVerificationOutcome(ctx, deps, user, result, {
        callbackData: `topup:binance:fallback:${draft.depositId}`,
        label: 'Try Again',
      });
    } catch (err: unknown) {
      await handlePaymentsError(ctx, deps, user, err, {
        retryCallback: `topup:binance:fallback:${draft.depositId}`,
        retryLabel: '🔎 Try Again',
        forceNewMessage: true,
      });
    }
    return;
  }

  if (step === 'TOPUP_BYBIT_SENDER_UID') {
    const parsedUid = verifyBybitDepositSchema.shape.senderBybitUid.safeParse(rawText);
    if (!parsedUid.success) {
      await renderScreen(
        ctx,
        '⚠️ Please enter a valid <b>Sender Bybit UID</b> (1–128 characters):',
        topupCancelKeyboard(),
        { forceNewMessage: true },
      );
      return;
    }

    const updatedDraft: PendingDepositDraft = {
      ...draft,
      senderAccountId: parsedUid.data,
    };
    ctx.session = {
      step: 'TOPUP_BYBIT_TX_ID',
      pendingOrder: null,
      pendingDeposit: updatedDraft,
    };
    await renderScreen(
      ctx,
      [
        '🟠 <b>Bybit Pay Verification (2/2)</b>',
        '',
        `🆔 <b>Sender Bybit UID:</b> <code>${escapeHtml(parsedUid.data)}</code>`,
        '',
        'Now please enter the Bybit internal transfer <b>TxID</b>:',
      ].join('\n'),
      topupCancelKeyboard(),
      { forceNewMessage: true },
    );
    return;
  }

  if (step === 'TOPUP_BYBIT_TX_ID') {
    const parsed = verifyBybitDepositSchema.safeParse({
      depositId: draft.depositId,
      senderBybitUid: draft.senderAccountId ?? '',
      txId: rawText,
    });
    if (!parsed.success) {
      await renderScreen(
        ctx,
        '⚠️ Please enter a valid Bybit <b>TxID</b> (1–128 characters):',
        topupCancelKeyboard(),
        { forceNewMessage: true },
      );
      return;
    }

    try {
      const result = await deps.paymentsService.verifyBybitDeposit({
        userId: user.id,
        depositId: draft.depositId,
        senderBybitUid: parsed.data.senderBybitUid,
        txId: parsed.data.txId,
      });
      await renderVerificationOutcome(ctx, deps, user, result, {
        callbackData: `topup:bybit:submit:${draft.depositId}`,
        label: 'Try Again',
      });
    } catch (err: unknown) {
      await handlePaymentsError(ctx, deps, user, err, {
        retryCallback: `topup:bybit:submit:${draft.depositId}`,
        retryLabel: '🔄 Try Again',
        forceNewMessage: true,
      });
    }
    return;
  }

  if (step === 'TOPUP_BEP20_TX_HASH') {
    const parsedHash = txHashSchema.safeParse(rawText);
    if (!parsedHash.success) {
      await renderScreen(
        ctx,
        [
          '⚠️ <b>Invalid transaction hash.</b>',
          '',
          'Must be a valid <code>0x</code>-prefixed 64-hex BSC transaction hash (66 characters total).',
          'Please enter your BEP-20 <b>TxHash</b> again:',
        ].join('\n'),
        topupCancelKeyboard(),
        { forceNewMessage: true },
      );
      return;
    }

    try {
      const deposit = await deps.paymentsService.submitBep20TxHash({
        userId: user.id,
        depositId: draft.depositId,
        txHash: parsedHash.data,
      });
      resetSession(ctx);

      const confs = deposit.confirmations ?? 0;
      const html =
        deposit.status === DepositStatus.VERIFIED_CREDITED
          ? [
              '✅ <b>BEP-20 Deposit Credited</b>',
              '',
              `🔖 <b>Deposit:</b> <code>${escapeHtml(deposit.depositCode)}</code>`,
              `💵 <b>Credited:</b> <code>+${escapeHtml(deposit.creditedAmount)} USDT</code>`,
              `🔗 <b>TxHash:</b> <code>${escapeHtml(deposit.txHash ?? parsedHash.data)}</code>`,
            ].join('\n')
          : [
              '🔄 <b>BEP-20 Transaction Submitted</b>',
              '',
              `🔖 <b>Deposit:</b> <code>${escapeHtml(deposit.depositCode)}</code>`,
              `📌 <b>Status:</b> <b>${escapeHtml(deposit.status)}</b>`,
              `🔗 <b>TxHash:</b> <code>${escapeHtml(deposit.txHash ?? parsedHash.data)}</code>`,
              `🛡 <b>Confirmations:</b> ${confs}/${BSC_MIN_CONFIRMATIONS}`,
              '',
              `Your wallet will be credited automatically once <b>${BSC_MIN_CONFIRMATIONS}</b> confirmations are reached on BSC.`,
            ].join('\n');

      const kb = new InlineKeyboard()
        .text('Deposit History', 'wallet:deposits:1')
        .text('Wallet', 'wallet:home')
        .row()
        .text('Home', 'nav:home');
      await renderScreen(ctx, html, kb, { forceNewMessage: true });
    } catch (err: unknown) {
      await handlePaymentsError(ctx, deps, user, err, {
        retryCallback: `topup:bep20:submit:${draft.depositId}`,
        retryLabel: '🔗 Submit Another TxHash',
        forceNewMessage: true,
      });
    }
  }
}

/** Registers all Main Customer Bot commands, callback queries, and Redis FSM handlers. */
export function registerCustomerBotHandlers(
  bot: Bot<CustomerBotContext>,
  deps: CustomerBotHandlerDeps,
): void {
  bot.command('start', async (ctx) => {
    if (!ctx.from) {
      return;
    }
    resetSession(ctx);
    const rawPayload = typeof ctx.match === 'string' ? ctx.match.trim() : '';
    const refMatch = rawPayload.match(/^ref_([A-Za-z0-9]+)$/i);
    const referralCode = refMatch?.[1];

    const result = await deps.usersService.registerOrLoad(
      {
        telegramId: String(ctx.from.id),
        username: ctx.from.username ?? null,
        firstName: ctx.from.first_name ?? null,
        lastName: ctx.from.last_name ?? null,
      },
      referralCode,
    );

    if (!(await guardNotBlocked(ctx, result.user))) {
      return;
    }
    await sendPersistentMenuDock(ctx);
    await showHomeScreen(ctx, result.user, result.referralApplied);
  });

  bot.command(['menu', 'home'], async (ctx) => {
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await sendPersistentMenuDock(ctx);
    await showHomeScreen(ctx, user);
  });

  bot.command('search', async (ctx) => {
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    await showSearchPrompt(ctx, deps, { forceNewMessage: true });
  });

  bot.command('support', async (ctx) => {
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    await renderScreen(ctx, '🛟 <b>Customer Support</b>\n\nCreate a ticket or review your recent conversations.', supportHomeKeyboard());
  });

  bot.command('cancel', async (ctx) => {
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await renderScreen(ctx, '❌ Current action cancelled.', homeMenuKeyboard());
  });

  bot.callbackQuery('nav:home', async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await showHomeScreen(ctx, user);
  });

  bot.callbackQuery('cat:root', async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await showCatalogRoot(ctx, deps, user);
  });

  bot.callbackQuery('cat:search', async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    await showSearchPrompt(ctx, deps);
  });

  bot.callbackQuery('nick:home', async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    await showNicknameCheckMenu(ctx, deps);
  });

  bot.callbackQuery(/^nick:prod:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    const product = (await deps.productsService.findAll()).find(
      (p) => p.id === ctx.match[1]! && p.isActive,
    );
    if (!product) {
      await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
      return;
    }
    ctx.session = {
      ...createInitialCustomerSession(),
      step: 'CHECKING_NICKNAME',
      pendingNicknameCheckProductId: product.id,
    };
    await renderScreen(
      ctx,
      `🔎 <b>${escapeHtml(product.name)} — Player Name Check</b>\n\nSend the Player ID you want to verify:`,
      new InlineKeyboard().text('Back', 'nick:home').text('Home', 'nav:home'),
    );
  });

  bot.callbackQuery(/^cat:([a-fA-F0-9]{24}):(\d+)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    const categoryId = ctx.match[1]!;
    const page = Number.parseInt(ctx.match[2]!, 10) || 1;
    await showCategoryPage(ctx, deps, categoryId, page);
  });

  bot.callbackQuery(/^prod:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await showProductDetail(ctx, deps, ctx.match[1]!);
  });

  bot.callbackQuery(/^pkg:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await showPackageDetail(ctx, deps, user, ctx.match[1]!);
  });

  bot.callbackQuery(/^qty:([a-fA-F0-9]{24}):(-?\d+)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    const packageId = ctx.match[1]!;
    const requestedQty = Number.parseInt(ctx.match[2]!, 10);
    await handleQuantitySelection(ctx, deps, user, packageId, requestedQty);
  });

  bot.callbackQuery(/^inp:sel:(\d+)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    const draft = ctx.session.pendingOrder;
    if (ctx.session.step !== 'COLLECTING_INPUT' || !draft) {
      await renderScreen(ctx, '⚠️ Input session expired.', homeOnlyKeyboard());
      return;
    }
    const allProducts = await deps.productsService.findAll();
    const product = allProducts.find((p) => p.id === draft.productId);
    const field = product ? getSortedInputSchema(product)[draft.inputStepIndex] : undefined;
    const optionIdx = Number.parseInt(ctx.match[1]!, 10);
    const chosen = field?.options?.[optionIdx];
    if (!chosen) {
      await renderScreen(ctx, '⚠️ Option is no longer valid.', homeOnlyKeyboard());
      return;
    }
    await advanceInputStep(ctx, deps, user, chosen);
  });

  bot.callbackQuery('inp:skip', async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await advanceInputStep(ctx, deps, user, '', { skip: true });
  });

  bot.callbackQuery('buy:confirm', async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await handleBuyConfirm(ctx, deps, user);
  });

  bot.callbackQuery('buy:cancel', async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await renderScreen(
      ctx,
      '❌ <b>Checkout cancelled.</b>',
      new InlineKeyboard().text('Discover Products', 'cat:root').text('Home', 'nav:home'),
    );
  });

  bot.callbackQuery(/^orders:(\d+)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }

    const requestedPage = Math.max(1, Number.parseInt(ctx.match[1]!, 10) || 1);
    await showOrdersPageScreen(ctx, deps, user, requestedPage);
  });

  bot.callbackQuery(/^ord:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    const order = await findUserOrderById(deps.ordersService, user.id, ctx.match[1]!);
    if (!order) {
      await renderScreen(
        ctx,
        '⚠️ Order not found.',
        new InlineKeyboard().text('My Orders', 'orders:1').text('Home', 'nav:home'),
      );
      return;
    }
    const kb = new InlineKeyboard().text('My Orders', 'orders:1').text('Home', 'nav:home');
    await renderScreen(ctx, formatOrderDetailHtml(order), kb);
  });

  bot.callbackQuery(/^ord:reply:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    const order = await findUserOrderById(deps.ordersService, user.id, ctx.match[1]!);
    if (!order || !order.awaitingCustomerInfo || !deps.manualFulfillmentService) {
      await renderScreen(ctx, 'This order is no longer waiting for information. Your other orders are unchanged.', new InlineKeyboard().text('My Orders', 'orders:1').text('Home', 'nav:home'));
      return;
    }
    ctx.session = { ...createInitialCustomerSession(), step: 'REPLYING_ORDER', pendingOrderReply: { orderId: order.id, orderCode: order.orderCode } };
    await renderScreen(ctx, `📨 <b>Reply for ${escapeHtml(order.orderCode)}</b>\n\nSend the requested information in a private message.`, new InlineKeyboard().text('Cancel', 'buy:cancel'));
  });

  bot.callbackQuery('support:home', async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    await renderScreen(ctx, '🛟 <b>Customer Support</b>\n\nCreate a ticket or review your recent conversations.', supportHomeKeyboard());
  });

  bot.callbackQuery('support:new', async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    ctx.session = { ...createInitialCustomerSession(), pendingSupport: { step: 'TOPIC' } };
    const keyboard = new InlineKeyboard();
    for (const topic of Object.values(TicketTopic)) keyboard.text(topic.replace('_', ' '), `support:topic:${topic}`).row();
    keyboard.text('Cancel', 'support:home');
    await renderScreen(ctx, 'Choose a topic for your support ticket:', keyboard);
  });

  bot.callbackQuery(/^support:topic:(ORDER|DEPOSIT|WALLET|DELIVERY|FAILED_TX|OTHER)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    const topic = ctx.match[1]! as TicketTopic;
    ctx.session.pendingSupport = { step: 'LINK_KIND', topic };
    const keyboard = new InlineKeyboard().text('Link an Order', 'support:link:orders').row()
      .text('Link a Deposit', 'support:link:deposits').row()
      .text('Skip Link', 'support:link:skip');
    await renderScreen(ctx, 'Would you like to link one recent order or deposit?', keyboard);
  });

  bot.callbackQuery('support:link:orders', async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    const orders = await deps.ordersService.listByUser(user.id, 1, 5);
    const keyboard = new InlineKeyboard();
    for (const order of orders.items) keyboard.text(`${order.orderCode} · ${order.status}`, `support:link:order:${order.id}`).row();
    keyboard.text('Skip Link', 'support:link:skip');
    await renderScreen(ctx, 'Select a recent order to attach:', keyboard);
  });

  bot.callbackQuery('support:link:deposits', async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    const deposits = await deps.paymentsService.listUserDeposits(user.id, 1, 5);
    const keyboard = new InlineKeyboard();
    for (const deposit of deposits.items) keyboard.text(`${deposit.depositCode} · ${deposit.status}`, `support:link:deposit:${deposit.id}`).row();
    keyboard.text('Skip Link', 'support:link:skip');
    await renderScreen(ctx, 'Select a recent deposit to attach:', keyboard);
  });

  bot.callbackQuery('support:link:skip', async (ctx) => {
    await safeAnswerCallback(ctx);
    const pending = ctx.session.pendingSupport;
    if (!pending?.topic) return;
    ctx.session.step = 'SUPPORT_MESSAGE';
    ctx.session.pendingSupport = { ...pending, step: 'MESSAGE' };
    await renderScreen(ctx, 'Send your message, or attach a photo or document.');
  });

  bot.callbackQuery(/^support:link:(order|deposit):([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const pending = ctx.session.pendingSupport;
    if (!pending?.topic) return;
    ctx.session.step = 'SUPPORT_MESSAGE';
    ctx.session.pendingSupport = {
      ...pending,
      step: 'MESSAGE',
      ...(ctx.match[1] === 'order' ? { relatedOrderId: ctx.match[2]! } : { relatedDepositId: ctx.match[2]! }),
    };
    await renderScreen(ctx, 'Send your message, or attach a photo or document.');
  });

  bot.callbackQuery(/^support:tickets:(\d+)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user)) || !deps.supportService) return;
    const page = await deps.supportService.listUserTickets(user.id, Number(ctx.match[1]) || 1, 5);
    const keyboard = new InlineKeyboard();
    for (const ticket of page.items) keyboard.text(`${ticket.ticketCode} · ${ticket.status}`, `support:view:${ticket.id}`).row();
    keyboard.text('New Ticket', 'support:new').row().text('Home', 'support:home');
    await renderScreen(ctx, page.items.length ? '🎫 <b>Your support tickets</b>' : 'You have no support tickets yet.', keyboard);
  });

  bot.callbackQuery(/^support:view:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user)) || !deps.supportService) return;
    const ticket = await deps.supportService.getUserTicketById(user.id, ctx.match[1]!);
    const keyboard = new InlineKeyboard();
    if (ticket.status === 'OPEN' || ticket.status === 'IN_PROGRESS') keyboard.text('Reply', `support:reply:${ticket.id}`).row();
    keyboard.text('My Tickets', 'support:tickets:1').text('Home', 'nav:home');
    await renderScreen(ctx, supportTicketHtml(ticket), keyboard);
  });

  bot.callbackQuery(/^support:reply:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user)) || !deps.supportService) return;
    ctx.session = { ...createInitialCustomerSession(), step: 'SUPPORT_REPLY', pendingSupport: { step: 'REPLY', ticketId: ctx.match[1]! } };
    await renderScreen(ctx, 'Send a reply to support, or attach a photo or document.');
  });

  bot.callbackQuery('wallet:home', async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await showWalletHomeScreen(ctx, deps, user);
  });

  bot.callbackQuery(/^wallet:deposits:(\d+)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }

    const requestedPage = Math.max(1, Number.parseInt(ctx.match[1]!, 10) || 1);
    const firstPass = await deps.paymentsService.listUserDeposits(
      user.id,
      requestedPage,
      DEPOSITS_PAGE_SIZE,
    );
    const totalPages = Math.max(1, Math.ceil(firstPass.total / DEPOSITS_PAGE_SIZE));
    const safePage = Math.min(requestedPage, totalPages);
    const pageData =
      safePage === requestedPage
        ? firstPass
        : await deps.paymentsService.listUserDeposits(user.id, safePage, DEPOSITS_PAGE_SIZE);

    const kb = new InlineKeyboard();
    for (const dep of pageData.items) {
      const resume = pendingDepositResumeButton(dep);
      if (resume) {
        kb.text(resume.label, resume.callbackData).row();
      }
    }
    if (totalPages > 1) {
      if (safePage > 1) {
        kb.text('Prev', `wallet:deposits:${safePage - 1}`);
      }
      if (safePage < totalPages) {
        kb.text('Next', `wallet:deposits:${safePage + 1}`);
      }
      kb.row();
    }
    kb.text('Top Up Wallet', 'topup:home')
      .text('Wallet', 'wallet:home')
      .row()
      .text('Home', 'nav:home');

    await renderScreen(
      ctx,
      formatDepositHistoryHtml(pageData.items, safePage, totalPages, pageData.total),
      kb,
    );
  });

  bot.callbackQuery(/^wallet:ledger:(\d+)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    const requestedPage = Math.max(1, Number.parseInt(ctx.match[1]!, 10) || 1);
    const firstPass = await deps.walletService.listUserTransactions(user.id, {
      page: requestedPage,
      limit: WALLET_LEDGER_PAGE_SIZE,
    });
    const totalPages = Math.max(1, Math.ceil(firstPass.total / WALLET_LEDGER_PAGE_SIZE));
    const safePage = Math.min(requestedPage, totalPages);
    const pageData =
      safePage === requestedPage
        ? firstPass
        : await deps.walletService.listUserTransactions(user.id, {
            page: safePage,
            limit: WALLET_LEDGER_PAGE_SIZE,
          });

    const kb = new InlineKeyboard();
    if (totalPages > 1) {
      if (safePage > 1) {
        kb.text('Prev', `wallet:ledger:${safePage - 1}`);
      }
      if (safePage < totalPages) {
        kb.text('Next', `wallet:ledger:${safePage + 1}`);
      }
      kb.row();
    }
    kb.text('Back to Wallet', 'wallet:home').text('Home', 'nav:home');

    await renderScreen(
      ctx,
      formatWalletLedgerHtml(user.walletBalance, pageData.items, safePage, totalPages),
      kb,
    );
  });

  bot.callbackQuery('ref:home', async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await showReferralHomeScreen(ctx, deps, user);
  });

  bot.callbackQuery(['topup:home', 'topup:coming_soon'], async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await showTopupHome(ctx, deps, user);
  });

  bot.callbackQuery(/^topup:method:(BINANCE_PAY_RO|BYBIT_PAY_RO|BEP20_USDT)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await handleTopupMethodSelection(ctx, deps, user, ctx.match[1]! as DepositMethod);
  });

  bot.callbackQuery(/^topup:binance:fallback:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    if (!(await guardCanDeposit(ctx, user))) {
      return;
    }
    if (!(await guardStoreOpen(ctx, deps))) {
      return;
    }
    const depositId = ctx.match[1]!;
    ctx.session = {
      step: 'TOPUP_BINANCE_ORDER_ID',
      pendingOrder: null,
      pendingDeposit: {
        depositId,
        method: DepositMethod.BINANCE_PAY_RO,
      },
    };
    await renderScreen(
      ctx,
      [
        '🟡 <b>Binance Pay Verification (1/2)</b>',
        '',
        'Please enter your Binance Pay <b>Order ID</b>:',
      ].join('\n'),
      topupCancelKeyboard(),
    );
  });

  bot.callbackQuery(/^topup:bybit:submit:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    if (!(await guardCanDeposit(ctx, user))) {
      return;
    }
    if (!(await guardStoreOpen(ctx, deps))) {
      return;
    }
    const depositId = ctx.match[1]!;
    ctx.session = {
      step: 'TOPUP_BYBIT_SENDER_UID',
      pendingOrder: null,
      pendingDeposit: {
        depositId,
        method: DepositMethod.BYBIT_PAY_RO,
      },
    };
    await renderScreen(
      ctx,
      [
        '🟠 <b>Bybit Pay Verification (1/2)</b>',
        '',
        'Please enter your <b>Sender Bybit UID</b>:',
      ].join('\n'),
      topupCancelKeyboard(),
    );
  });

  bot.callbackQuery(/^topup:bep20:submit:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    if (!(await guardCanDeposit(ctx, user))) {
      return;
    }
    if (!(await guardStoreOpen(ctx, deps))) {
      return;
    }
    const depositId = ctx.match[1]!;
    ctx.session = {
      step: 'TOPUP_BEP20_TX_HASH',
      pendingOrder: null,
      pendingDeposit: {
        depositId,
        method: DepositMethod.BEP20_USDT,
      },
    };
    await renderScreen(
      ctx,
      [
        '⛓ <b>BEP-20 Transaction Hash</b>',
        '',
        'Please enter your BSC (BEP-20) transaction hash (<code>0x...</code>):',
      ].join('\n'),
      topupCancelKeyboard(),
    );
  });

  bot.callbackQuery('topup:cancel', async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await renderScreen(
      ctx,
      '❌ <b>Top-up action cancelled.</b>',
      new InlineKeyboard()
        .text('Top Up Wallet', 'topup:home')
        .text('Wallet', 'wallet:home')
        .row()
        .text('Home', 'nav:home'),
    );
  });

  bot.on('callback_query:data', async (ctx) => {
    await safeAnswerCallback(ctx, 'Action expired. Use /start to refresh.');
  });

  bot.on('message:text', async (ctx) => {
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }

    const menuAction = matchPersistentMenuAction(ctx.message.text);
    if (menuAction) {
      resetSession(ctx);
      switch (menuAction) {
        case 'discover_products':
          await showCatalogRoot(ctx, deps, user);
          return;
        case 'game_top_up': {
          const allCats = await deps.categoriesService.findAll();
          const topupCat = allCats.find(
            (c) =>
              c.isActive &&
              c.parentId === null &&
              (c.slug === 'game-top-up' || /game top-?up/i.test(c.name)),
          );
          if (topupCat) {
            await showCategoryPage(ctx, deps, topupCat.id, 1);
          } else {
            await showCatalogRoot(ctx, deps, user);
          }
          return;
        }
        case 'my_wallet':
          await showWalletHomeScreen(ctx, deps, user, { forceNewMessage: true });
          return;
        case 'my_orders':
          await showOrdersPageScreen(ctx, deps, user, 1, { forceNewMessage: true });
          return;
        case 'search_games':
          await showSearchPrompt(ctx, deps, { forceNewMessage: true });
          return;
        case 'player_check':
          await showNicknameCheckMenu(ctx, deps, { forceNewMessage: true });
          return;
        case 'topup_wallet':
          await showTopupHome(ctx, deps, user);
          return;
        case 'referrals':
          await showReferralHomeScreen(ctx, deps, user, { forceNewMessage: true });
          return;
        case 'support':
          await renderScreen(
            ctx,
            '🛟 <b>Customer Support</b>\n\nCreate a ticket or review your recent conversations.',
            supportHomeKeyboard(),
            { forceNewMessage: true },
          );
          return;
      }
    }

    if (ctx.session.step === 'SEARCHING_CATALOG') {
      await handleCatalogSearchQuery(ctx, deps, ctx.message.text);
      return;
    }

    if (ctx.session.step === 'CHECKING_NICKNAME') {
      await handleNicknameCheckInput(ctx, deps, ctx.message.text);
      return;
    }

    if (ctx.session.pendingOrderReply && deps.manualFulfillmentService) {
      const pending = ctx.session.pendingOrderReply;
      try {
        const reply = await deps.manualFulfillmentService.submitCustomerInfoReply(user.id, pending.orderId, ctx.message.text);
        resetSession(ctx);
        await renderScreen(ctx, `✅ Your reply was sent to the operator for <code>${escapeHtml(reply.orderCode)}</code>.`, new InlineKeyboard().text('My Orders', 'orders:1').text('Home', 'nav:home'), { forceNewMessage: true });
      } catch (error) {
        resetSession(ctx);
        await renderScreen(ctx, error instanceof NotFoundException ? 'This order is no longer waiting for information.' : 'Your reply could not be sent. Please contact support.', new InlineKeyboard().text('Support', 'support:home').text('Home', 'nav:home'), { forceNewMessage: true });
      }
      return;
    }

    if (ctx.session.pendingSupport && ['MESSAGE', 'REPLY'].includes(ctx.session.pendingSupport.step)) {
      await handleSupportInput(ctx, deps, user, ctx.message.text, []);
      return;
    }

    if (ctx.session.step === 'COLLECTING_INPUT' && ctx.session.pendingOrder) {
      await advanceInputStep(ctx, deps, user, ctx.message.text, { forceNewMessage: true });
      return;
    }

    if (ctx.session.step === 'CONFIRMING_ORDER' && ctx.session.pendingOrder) {
      await renderScreen(
        ctx,
        'ℹ️ Please tap <b>✅ Confirm Order</b> or <b>❌ Cancel</b> on the confirmation message.',
        new InlineKeyboard().text('Confirm Order', 'buy:confirm').text('Cancel', 'buy:cancel'),
        { forceNewMessage: true },
      );
      return;
    }

    if (
      ctx.session.pendingDeposit &&
      (ctx.session.step === 'TOPUP_BINANCE_ORDER_ID' ||
        ctx.session.step === 'TOPUP_BINANCE_SENDER_ID' ||
        ctx.session.step === 'TOPUP_BYBIT_SENDER_UID' ||
        ctx.session.step === 'TOPUP_BYBIT_TX_ID' ||
        ctx.session.step === 'TOPUP_BEP20_TX_HASH')
    ) {
      await handleTopupTextInput(ctx, deps, user, ctx.message.text);
      return;
    }

    await renderScreen(
      ctx,
      '👋 Use /start or tap a button below to open the storefront.',
      homeMenuKeyboard(),
      { forceNewMessage: true },
    );
  });

  bot.on(['message:photo', 'message:document'], async (ctx) => {
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    if (!ctx.session.pendingSupport || !['MESSAGE', 'REPLY'].includes(ctx.session.pendingSupport.step)) {
      await renderScreen(ctx, 'Use 🛟 Customer Support to attach a file to a ticket.', supportHomeKeyboard(), { forceNewMessage: true });
      return;
    }
    const message = ctx.message;
    let attachment: TicketAttachmentDto | undefined;
    if ('photo' in message && message.photo?.length) {
      const photo = message.photo[message.photo.length - 1]!;
      attachment = { telegramFileId: photo.file_id, mimeType: 'image/jpeg', fileName: `photo-${photo.file_unique_id}.jpg`, mediaType: 'PHOTO' };
    } else if ('document' in message && message.document) {
      const document = message.document;
      attachment = { telegramFileId: document.file_id, mimeType: document.mime_type ?? 'application/octet-stream', fileName: document.file_name ?? `document-${document.file_unique_id}`, mediaType: 'DOCUMENT' };
    }
    if (attachment) await handleSupportInput(ctx, deps, user, ('caption' in message ? message.caption : undefined) ?? '', [attachment]);
  });
}

async function handleSupportInput(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  text: string,
  attachments: TicketAttachmentDto[],
): Promise<void> {
  const pending = ctx.session.pendingSupport;
  if (!pending || !deps.supportService) {
    resetSession(ctx);
    await renderScreen(ctx, 'Support is temporarily unavailable.', homeOnlyKeyboard(), { forceNewMessage: true });
    return;
  }
  try {
    if (pending.step === 'MESSAGE' && pending.topic) {
      const ticket = await deps.supportService.createCustomerTicket(user.id, {
        topic: pending.topic,
        relatedOrderId: pending.relatedOrderId,
        relatedDepositId: pending.relatedDepositId,
        message: text.trim() || (attachments.length ? 'Attachment submitted.' : ''),
        attachments,
      });
      resetSession(ctx);
      await renderScreen(ctx, `✅ Ticket <code>${escapeHtml(ticket.ticketCode)}</code> was created.`, new InlineKeyboard().text('My Tickets', 'support:tickets:1').text('Home', 'nav:home'), { forceNewMessage: true });
      return;
    }
    if (pending.step === 'REPLY' && pending.ticketId) {
      const ticket = await deps.supportService.appendCustomerReply(user.id, pending.ticketId, { text: text.trim(), attachments });
      resetSession(ctx);
      await renderScreen(ctx, `✅ Reply added to <code>${escapeHtml(ticket.ticketCode)}</code>.`, new InlineKeyboard().text('My Tickets', 'support:tickets:1').text('Home', 'nav:home'), { forceNewMessage: true });
      return;
    }
  } catch (error) {
    resetSession(ctx);
    const message = error instanceof ConflictException ? 'You already have three open tickets. Close or resolve one before opening another.' : 'Your support message could not be sent. Please try again.';
    await renderScreen(ctx, message, supportHomeKeyboard(), { forceNewMessage: true });
    return;
  }
  resetSession(ctx);
}
