import { randomBytes } from 'node:crypto';
import {
  compareUsdt,
  FulfillmentMode,
  InputFieldType,
  InputSchemaFieldDto,
  multiplyUsdt,
  subUsdt,
  UserStatus,
} from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Bot, InlineKeyboard } from 'grammy';
import { CategoriesService, CategoryView } from '../../catalog/categories.service';
import { PackagesService, PackageView } from '../../catalog/packages.service';
import { ProductsService, ProductView } from '../../catalog/products.service';
import { CUSTOMER_COPY } from '../../notifications/customer-copy';
import {
  buildEmojiCallbackButton,
  editHtmlWithEmojiFallback,
  escapeHtml,
  extractTelegramErrorInfo,
  renderEmojiTag,
  sendHtmlWithEmojiFallback,
  TelegramHtmlApi,
  TelegramSendExtra,
} from '../../notifications/telegram-html.util';
import { CustomerOrderView, OrdersService } from '../../orders/orders.service';
import { SettingsService } from '../../settings/settings.service';
import { UsersService, UserView } from '../../users/users.service';
import { WalletService, WalletTxView } from '../../wallet/wallet.service';
import {
  createInitialCustomerSession,
  CustomerBotContext,
  PendingOrderDraft,
} from './customer-bot.context';

const CATALOG_PAGE_SIZE = 8;
const ORDERS_PAGE_SIZE = 5;
const WALLET_LEDGER_PAGE_SIZE = 5;
const PHASE_3_4_NOTICE = 'This fulfillment mode opens in Phase 3/4 — check back soon.';

export interface CustomerBotHandlerDeps {
  usersService: UsersService;
  walletService: WalletService;
  categoriesService: CategoriesService;
  productsService: ProductsService;
  packagesService: PackagesService;
  ordersService: OrdersService;
  settingsService: SettingsService;
}

function toTelegramHtmlApi(ctx: CustomerBotContext): TelegramHtmlApi {
  return {
    sendMessage: (chatId, text, extra) => ctx.api.sendMessage(chatId, text, extra),
    editMessageText: (chatId, msgId, text, extra) =>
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
        /message to edit not found|message can't be edited/i.test(info.description)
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

function homeMenuKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('🛍 Browse Store', 'cat:root')
    .row()
    .text('📦 My Orders', 'orders:1')
    .text('💳 Wallet', 'wallet:home')
    .row()
    .text('🤝 Referral Program', 'ref:home')
    .text('💳 Top Up Wallet', 'topup:coming_soon');
}

function homeOnlyKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text('🏠 Home', 'nav:home');
}

function shortfallKeyboard(packageId: string): InlineKeyboard {
  return new InlineKeyboard()
    .text('💳 Top Up Wallet', 'topup:coming_soon')
    .row()
    .text('⬅️ Back', `pkg:${packageId}`)
    .text('🏠 Home', 'nav:home');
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

async function guardCanOrder(ctx: CustomerBotContext, user: UserView): Promise<boolean> {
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

async function guardStoreOpen(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
): Promise<boolean> {
  const settings = await deps.settingsService.getSettings();
  if (settings.maintenanceMode) {
    await renderScreen(
      ctx,
      CUSTOMER_COPY.maintenance(settings.maintenanceMessage),
      homeOnlyKeyboard(),
    );
    return false;
  }
  return true;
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
    keyboard.text('⏭ Skip', 'inp:skip').row();
  }
  keyboard.text('❌ Cancel', 'buy:cancel');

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
  };

  const confirmHtml = CUSTOMER_COPY.checkoutConfirm({
    productName: product.name,
    packageName: pkg.name,
    quantity: draft.quantity,
    unitPrice: pkg.price,
    totalAmount,
    balanceBefore: user.walletBalance,
    balanceAfter,
    customerInputs: maskedInputs,
  });

  const keyboard = new InlineKeyboard()
    .text('✅ Confirm Order', 'buy:confirm')
    .text('❌ Cancel', 'buy:cancel');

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
    ...rootCategories.map(
      (c) => `${renderEmojiTag(c.customEmojiId, c.fallbackEmoji)} <b>${escapeHtml(c.name)}</b>`,
    ),
  ];

  const keyboard = new InlineKeyboard();
  for (const cat of rootCategories) {
    keyboard
      .add(
        buildEmojiCallbackButton({
          text: cat.name,
          callbackData: `cat:${cat.id}:1`,
          customEmojiId: cat.customEmojiId,
          fallbackEmoji: cat.fallbackEmoji,
        }),
      )
      .row();
  }
  keyboard.text('🏠 Home', 'nav:home');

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
  const [allCategories, categoryProducts] = await Promise.all([
    deps.categoriesService.findAll(),
    deps.productsService.findAll(categoryId),
  ]);

  const category = allCategories.find((c) => c.id === categoryId && c.isActive);
  if (!category) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
    return;
  }

  const subCategories: CategoryView[] = allCategories.filter(
    (c) => c.isActive && c.parentId === categoryId,
  );
  const activeProducts: ProductView[] = categoryProducts.filter((p) => p.isActive);

  type CatalogEntry =
    | { kind: 'category'; item: CategoryView }
    | { kind: 'product'; item: ProductView };

  const entries: CatalogEntry[] = [
    ...subCategories.map((item) => ({ kind: 'category' as const, item })),
    ...activeProducts.map((item) => ({ kind: 'product' as const, item })),
  ];

  const header = CUSTOMER_COPY.catalogCategory({
    emoji: renderEmojiTag(category.customEmojiId, category.fallbackEmoji),
    name: category.name,
    hasChildren: subCategories.length > 0,
  });

  const backTarget = category.parentId ? `cat:${category.parentId}:1` : 'cat:root';
  if (entries.length === 0) {
    const emptyKb = new InlineKeyboard()
      .text('⬅️ Back', backTarget)
      .text('🏠 Home', 'nav:home');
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
    const tag = renderEmojiTag(entry.item.customEmojiId, entry.item.fallbackEmoji);
    const suffix = entry.kind === 'category' ? ' (Category)' : '';
    return `${tag} <b>${escapeHtml(entry.item.name)}</b>${suffix}`;
  });

  const footer = totalPages > 1 ? `\n\n<i>Page ${safePage}/${totalPages}</i>` : '';
  const html = `${header}\n\n${itemLines.join('\n')}${footer}`;

  const keyboard = new InlineKeyboard();
  for (const entry of pageEntries) {
    const cb = entry.kind === 'category' ? `cat:${entry.item.id}:1` : `prod:${entry.item.id}`;
    keyboard
      .add(
        buildEmojiCallbackButton({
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
      keyboard.text('⬅️ Prev', `cat:${categoryId}:${safePage - 1}`);
    }
    if (safePage < totalPages) {
      keyboard.text('Next ➡️', `cat:${categoryId}:${safePage + 1}`);
    }
    keyboard.row();
  }
  keyboard.text('⬅️ Back', backTarget).text('🏠 Home', 'nav:home');

  await renderScreen(ctx, html, keyboard);
}

async function showProductDetail(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  productId: string,
): Promise<void> {
  if (!(await guardStoreOpen(ctx, deps))) {
    return;
  }
  const [allProducts, productPackages] = await Promise.all([
    deps.productsService.findAll(),
    deps.packagesService.findAll(productId),
  ]);

  const product = allProducts.find((p) => p.id === productId && p.isActive);
  if (!product) {
    await renderScreen(ctx, CUSTOMER_COPY.catalogEmpty(), homeOnlyKeyboard());
    return;
  }

  const activePackages = productPackages.filter((pkg) => pkg.isActive);
  const header = CUSTOMER_COPY.productDetail({
    emoji: renderEmojiTag(product.customEmojiId, product.fallbackEmoji),
    name: product.name,
    description: product.description,
    fulfillmentMode: product.fulfillmentMode,
  });

  const pkgLines =
    activePackages.length > 0
      ? activePackages.map((pkg) => {
          const tag = renderEmojiTag(pkg.customEmojiId, pkg.fallbackEmoji);
          const stockInfo =
            product.fulfillmentMode === FulfillmentMode.AUTO_STOCK
              ? ` (Stock: ${pkg.stockCountCached})`
              : '';
          return `${tag} <b>${escapeHtml(pkg.name)}</b> — <code>${escapeHtml(pkg.price)} USDT</code>${stockInfo}`;
        })
      : ['<i>No packages available right now.</i>'];

  const keyboard = new InlineKeyboard();
  for (const pkg of activePackages) {
    keyboard
      .add(
        buildEmojiCallbackButton({
          text: `${pkg.name} — ${pkg.price} USDT`,
          callbackData: `pkg:${pkg.id}`,
          customEmojiId: pkg.customEmojiId,
          fallbackEmoji: pkg.fallbackEmoji,
        }),
      )
      .row();
  }
  keyboard.text('⬅️ Back', `cat:${product.categoryId}:1`).text('🏠 Home', 'nav:home');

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
    emoji: renderEmojiTag(pkg.customEmojiId, pkg.fallbackEmoji),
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
    keyboard.text('⬅️ Back', `prod:${product.id}`).text('🏠 Home', 'nav:home');
    await renderScreen(ctx, `${detailHtml}\n\nℹ️ ${PHASE_3_4_NOTICE}`, keyboard);
    return;
  }

  if (pkg.stockCountCached < pkg.minQuantity) {
    keyboard.text('⬅️ Back', `prod:${product.id}`).text('🏠 Home', 'nav:home');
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
  keyboard.text('⬅️ Back', `prod:${product.id}`).text('🏠 Home', 'nav:home');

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

  if (product.fulfillmentMode !== FulfillmentMode.AUTO_STOCK) {
    resetSession(ctx);
    const kb = new InlineKeyboard().text('⬅️ Back', `prod:${product.id}`).text('🏠 Home', 'nav:home');
    await renderScreen(ctx, PHASE_3_4_NOTICE, kb);
    return;
  }

  const availableCount = pkg.stockCountCached;
  if (availableCount < pkg.minQuantity) {
    resetSession(ctx);
    const kb = new InlineKeyboard().text('⬅️ Back', `prod:${product.id}`).text('🏠 Home', 'nav:home');
    await renderScreen(ctx, '❌ <b>Out of Stock</b>\n\nPlease check back soon.', kb);
    return;
  }

  const maxAllowed = Math.min(pkg.maxQuantity, availableCount);
  const quantity = Math.max(pkg.minQuantity, Math.min(maxAllowed, requestedQuantity));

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
    await enterConfirmationStep(ctx, user, product, pkg, draft);
    return;
  }

  ctx.session = {
    step: 'COLLECTING_INPUT',
    pendingOrder: draft,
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
    await enterConfirmationStep(ctx, user, product, pkg, draft, options?.forceNewMessage);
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
    await enterConfirmationStep(ctx, user, product, pkg, draft, options?.forceNewMessage);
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
      new InlineKeyboard().text('🛍 Browse Store', 'cat:root').text('🏠 Home', 'nav:home'),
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
    const result = await deps.ordersService.createAutoStockOrder({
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
        new InlineKeyboard().text('📦 My Orders', 'orders:1').text('🏠 Home', 'nav:home'),
      );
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
      .text('📦 My Orders', 'orders:1')
      .text('🏠 Home', 'nav:home');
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
        new InlineKeyboard().text('🛍 Browse Store', 'cat:root').text('🏠 Home', 'nav:home'),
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
    await showHomeScreen(ctx, result.user, result.referralApplied);
  });

  bot.command(['menu', 'home'], async (ctx) => {
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await showHomeScreen(ctx, user);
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
      new InlineKeyboard().text('🛍 Browse Store', 'cat:root').text('🏠 Home', 'nav:home'),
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
    const firstPass = await deps.ordersService.listByUser(user.id, requestedPage, ORDERS_PAGE_SIZE);
    const totalPages = Math.max(1, Math.ceil(firstPass.total / ORDERS_PAGE_SIZE));
    const safePage = Math.min(requestedPage, totalPages);
    const pageData =
      safePage === requestedPage
        ? firstPass
        : await deps.ordersService.listByUser(user.id, safePage, ORDERS_PAGE_SIZE);

    const keyboard = new InlineKeyboard();
    for (const ord of pageData.items) {
      keyboard.text(`🧾 ${ord.orderCode} — ${ord.totalAmount} USDT`, `ord:${ord.id}`).row();
    }
    if (totalPages > 1) {
      if (safePage > 1) {
        keyboard.text('⬅️ Prev', `orders:${safePage - 1}`);
      }
      if (safePage < totalPages) {
        keyboard.text('Next ➡️', `orders:${safePage + 1}`);
      }
      keyboard.row();
    }
    keyboard.text('🏠 Home', 'nav:home');

    await renderScreen(
      ctx,
      formatOrdersListHtml(pageData.items, safePage, totalPages, pageData.total),
      keyboard,
    );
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
        new InlineKeyboard().text('⬅️ My Orders', 'orders:1').text('🏠 Home', 'nav:home'),
      );
      return;
    }
    const kb = new InlineKeyboard().text('⬅️ My Orders', 'orders:1').text('🏠 Home', 'nav:home');
    await renderScreen(ctx, formatOrderDetailHtml(order), kb);
  });

  bot.callbackQuery('wallet:home', async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    const txPage = await deps.walletService.listUserTransactions(user.id, { page: 1, limit: 3 });
    const kb = new InlineKeyboard()
      .text('💳 Top Up Wallet', 'topup:coming_soon')
      .text('📜 Ledger', 'wallet:ledger:1')
      .row()
      .text('🏠 Home', 'nav:home');
    await renderScreen(ctx, formatWalletHomeHtml(user, txPage.items, txPage.total), kb);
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
        kb.text('⬅️ Prev', `wallet:ledger:${safePage - 1}`);
      }
      if (safePage < totalPages) {
        kb.text('Next ➡️', `wallet:ledger:${safePage + 1}`);
      }
      kb.row();
    }
    kb.text('⬅️ Back to Wallet', 'wallet:home').text('🏠 Home', 'nav:home');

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
    const detail = await deps.usersService.findById(user.id);
    const botUsername = ctx.me?.username;
    const lines = [
      '🤝 <b>Referral Program (1% Commission)</b>',
      '',
      `🎁 <b>Your Referral Code:</b> <code>${escapeHtml(detail.referralCode)}</code>`,
    ];
    if (botUsername) {
      lines.push(
        `🔗 <b>Invite Link:</b> <code>https://t.me/${escapeHtml(botUsername)}?start=ref_${escapeHtml(detail.referralCode)}</code>`,
      );
    }
    lines.push(
      `👥 <b>Total Referred Users:</b> ${detail.referralStats.totalReferred}`,
      `💵 <b>Total Commission Earned:</b> <code>${escapeHtml(detail.referralStats.totalEarned)} USDT</code>`,
      '',
      'Earn 1% commission automatically when your referred friends complete eligible orders!',
    );

    await renderScreen(ctx, lines.join('\n'), homeOnlyKeyboard());
  });

  bot.callbackQuery('topup:coming_soon', async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    const html = [
      '💳 <b>Wallet Top Up</b>',
      '',
      'Automated USDT deposits (Binance Pay, Bybit Pay, and BEP20 USDT) are coming soon!',
      '',
      `💰 <b>Current Balance:</b> <code>${escapeHtml(user.walletBalance)} USDT</code>`,
    ].join('\n');
    const kb = new InlineKeyboard().text('💳 Wallet', 'wallet:home').text('🏠 Home', 'nav:home');
    await renderScreen(ctx, html, kb);
  });

  bot.on('callback_query:data', async (ctx) => {
    await safeAnswerCallback(ctx, 'Action expired. Use /start to refresh.');
  });

  bot.on('message:text', async (ctx) => {
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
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
        new InlineKeyboard().text('✅ Confirm Order', 'buy:confirm').text('❌ Cancel', 'buy:cancel'),
        { forceNewMessage: true },
      );
      return;
    }

    await renderScreen(
      ctx,
      '👋 Use /start or tap a button below to open the storefront.',
      homeMenuKeyboard(),
      { forceNewMessage: true },
    );
  });
}
