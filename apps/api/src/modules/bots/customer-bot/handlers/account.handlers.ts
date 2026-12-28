import { tgEmoji } from '../../../notifications/custom-emojis';
import {
  compareUsdt,
  getReferralTier,
  OrderStatus,
  parseLoadedAccountPayload,
  REFERRAL_TIERS,
} from '@dsdukan/shared';
import { Bot, InlineKeyboard, InputFile } from 'grammy';
import { escapeHtml } from '../../../notifications/telegram-html.util';
import { CustomerOrderView, OrdersService } from '../../../orders/orders.service';
import { UserView } from '../../../users/users.service';
import { WalletTxView } from '../../../wallet/wallet.service';
import { CustomerBotContext } from '../customer-bot.context';
import {
  CustomerBotHandlerDeps,
  ORDERS_PAGE_SIZE,
  WALLET_LEDGER_PAGE_SIZE,
} from './types';
import {
  ensureUser,
  guardNotBlocked,
  homeOnlyKeyboard,
  renderScreen,
  resetSession,
  safeAnswerCallback,
  sendWithButtonIcons,
  setSessionState,
} from './ui.helpers';

function formatTxSign(amount: string): string {
  return amount.startsWith('-') ? amount : `+${amount}`;
}

function formatWalletHomeHtml(user: UserView, recent: WalletTxView[], total: number): string {
  const lines = [
    '<b>My Wallet</b>',
    '━━━━━━━━━━━━━━',
    `<b>Balance:</b> <code>${escapeHtml(user.walletBalance)} USDT</code>`,
    `<b>Transactions:</b> ${total}`,
  ];
  if (recent.length > 0) {
    lines.push('', '<b>Recent:</b>');
    for (const tx of recent) {
      lines.push(
        `• <code>${escapeHtml(formatTxSign(tx.amount))} USDT</code> · ${escapeHtml(tx.type)}`,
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
    `<b>Wallet Ledger</b> (${page}/${totalPages})`,
    `<b>Balance:</b> <code>${escapeHtml(balance)} USDT</code>`,
    '━━━━━━━━━━━━━━',
  ];
  if (items.length === 0) {
    lines.push('<i>No wallet transactions yet.</i>');
    return lines.join('\n');
  }

  for (const tx of items) {
    lines.push(
      `• <b>${escapeHtml(tx.type)}</b> · <code>${escapeHtml(formatTxSign(tx.amount))} USDT</code>`,
      `  After: <code>${escapeHtml(tx.balanceAfter)} USDT</code> · <i>${escapeHtml(tx.note)}</i>`,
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
  const lines = [`<b>My Orders</b> (${page}/${totalPages} · Total: ${total})`, ''];
  if (items.length === 0) {
    lines.push('<i>You have not placed any orders yet.</i>');
    return lines.join('\n');
  }
  lines.push('Select an order below:');
  return lines.join('\n');
}

function formatOrderDetailHtml(ord: CustomerOrderView): string {
  const pkgText =
    ord.quantity > 1
      ? `${escapeHtml(ord.packageName ?? 'Package')} (x${ord.quantity})`
      : escapeHtml(ord.packageName ?? 'Package');
  const lines = [
    '<b>Order Details</b>',
    '━━━━━━━━━━━━━━',
    `<b>Order:</b> <code>${escapeHtml(ord.orderCode)}</code>`,
    `<b>Status:</b> <b>${escapeHtml(ord.status)}</b>`,
    `<b>Product:</b> ${escapeHtml(ord.productName ?? 'Product')}`,
    `<b>Package:</b> ${pkgText}`,
    `<b>Total Paid:</b> <code>${escapeHtml(ord.totalAmount)} USDT</code>`,
  ];

  if (compareUsdt(ord.refundedAmount, '0.0000') > 0) {
    lines.push(`<b>Refunded:</b> <code>${escapeHtml(ord.refundedAmount)} USDT</code>`);
  }
  if (ord.failureReason) {
    lines.push(`<b>Note:</b> ${escapeHtml(ord.failureReason)}`);
  }

  const inputEntries = Object.entries(ord.customerInputsPlain ?? {});
  if (inputEntries.length > 0) {
    lines.push('');
    for (const [key, val] of inputEntries) {
      lines.push(`<b>${escapeHtml(key)}:</b> <code>${escapeHtml(val)}</code>`);
    }
  }

  if (ord.deliveredItems.length > 0) {
    lines.push('', '<b>Delivered Items:</b>');
    for (let i = 0; i < ord.deliveredItems.length; i += 1) {
      const item = ord.deliveredItems[i]!;
      const loaded = parseLoadedAccountPayload(item);
      if (loaded) {
        const prefix = ord.deliveredItems.length > 1 ? `<b>#${i + 1}</b>\n` : '';
        if (loaded.__loadedAccount === 'itunes') {
          lines.push(
            `${prefix}<b>iCloud Mail :</b> <code>${escapeHtml(loaded.email)}</code>\n<b>Password  :</b> <code>${escapeHtml(loaded.password)}</code>\n<b>Code Collect Link :</b> ${escapeHtml(loaded.codeCollectLink)}`,
          );
        } else if (loaded.details) {
          lines.push(`${prefix}${escapeHtml(loaded.details)}`);
        } else if (loaded.__loadedAccount === 'xbox') {
          lines.push(
            `${prefix}<b>Email :</b> <code>${escapeHtml(loaded.email ?? '')}</code>\n<b>Password :</b> <code>${escapeHtml(loaded.password ?? '')}</code>\n<b>2nd Mail Login Link :</b> ${escapeHtml(loaded.secondMailLink ?? '')}`,
          );
        } else {
          lines.push(
            `${prefix}<b>Email :</b> <code>${escapeHtml(loaded.email ?? '')}</code>\n<b>Verification Key :</b> <code>${escapeHtml(loaded.verificationKey ?? '')}</code>`,
          );
        }
      } else {
        const escaped = escapeHtml(item);
        const formatted = item.includes('\n') ? `<pre>${escaped}</pre>` : `<code>${escaped}</code>`;
        lines.push(`${i + 1}. ${formatted}`);
      }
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

export async function showWalletHomeScreen(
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

export async function showOrdersPageScreen(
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

export async function showReferralHomeScreen(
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
    `${tgEmoji('🤝')} <b>DS DUKAN – Referral Rewards Program</b>`,
    '',
    'Invite Friends. Earn Rewards. Grow Together!',
    '',
    'Earn exclusive rewards by inviting friends to DS DUKAN. The more successful users you refer, the higher your rewards!',
    '',
    `${tgEmoji('🎁')} <b>Your Referral Information</b>`,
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
    `<b>Pending Rewards (Weekly):</b> <code>${escapeHtml(detail.referralStats.pendingEarned)} USDT</code>`,
    `<b>Total Rewards Paid:</b> <code>${escapeHtml(detail.referralStats.totalEarned)} USDT</code>`,
    '',
    `${tgEmoji('🏆')} <b>Referral Tier System</b>`,
    '',
    'Unlock higher rewards as your successful referral count increases!',
    '',
    ...tierLines,
    '',
    `${tgEmoji('💰')} <b>How It Works</b>`,
    '',
    '• Share your unique referral link with friends.',
    '• Friends must register using your referral link.',
    '• Earn tiered rewards from order profit when your referred users complete eligible orders.',
    '• Rewards stay <b>Pending</b> and are automatically distributed to your wallet every week (Mondays 00:00 UTC).',
    '• Reach higher successful referral milestones to unlock better rewards.',
    '',
    `${tgEmoji('🚀')} <b>Start Inviting Today &amp; Turn Your Network Into Rewards!</b>`,
    '',
    'Thank you for being a part of DS DUKAN.',
  );

  const keyboard = new InlineKeyboard()
    .text('My Refer', 'ref:list:1')
    .row()
    .text('Home', 'nav:home');

  await renderScreen(ctx, lines.join('\n'), keyboard, options);
}

const REFERRALS_PAGE_SIZE = 8;

async function showMyReferralsScreen(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  requestedPage: number,
): Promise<void> {
  const firstPass = await deps.ordersService.listReferralsWithCommission(
    user.id,
    requestedPage,
    REFERRALS_PAGE_SIZE,
  );
  const totalPages = Math.max(1, Math.ceil(firstPass.total / REFERRALS_PAGE_SIZE));
  const safePage = Math.min(Math.max(1, requestedPage), totalPages);
  const pageData =
    safePage === requestedPage
      ? firstPass
      : await deps.ordersService.listReferralsWithCommission(
          user.id,
          safePage,
          REFERRALS_PAGE_SIZE,
        );

  const lines = [
    `${tgEmoji('👥')} <b>My Referrals</b> (Page ${safePage}/${totalPages} · Total: ${pageData.total})`,
    '━━━━━━━━━━━━━━',
    `${tgEmoji('⏳')} <b>Pending (Weekly Payout):</b> <code>${escapeHtml(pageData.totalCommissionPending)} USDT</code>`,
    `${tgEmoji('💰')} <b>Total Paid Commission:</b> <code>${escapeHtml(pageData.totalCommissionEarned)} USDT</code>`,
    '',
  ];

  if (pageData.items.length === 0) {
    lines.push(
      '<i>You have not referred anyone yet. Share your invite link to start earning commissions!</i>',
    );
  } else {
    const startIndex = (safePage - 1) * REFERRALS_PAGE_SIZE;
    for (let i = 0; i < pageData.items.length; i += 1) {
      const ref = pageData.items[i]!;
      const displayName = ref.username
        ? `@${ref.username.replace(/^@/, '')}`
        : ref.firstName?.trim() || `User ${ref.telegramId}`;
      const statusBadge = ref.isQualified ? `${tgEmoji('✅')} Active` : `${tgEmoji('⏳')} Pending`;
      const hasPending = Number(ref.commissionPending) > 0;
      const commissionLine = hasPending
        ? `   Orders: <b>${ref.completedOrders}</b> · ${tgEmoji('⏳')} Pending: <code>${escapeHtml(ref.commissionPending)} USDT</code> · Paid: <code>${escapeHtml(ref.commissionEarned)} USDT</code>`
        : `   Orders: <b>${ref.completedOrders}</b> · Paid: <code>${escapeHtml(ref.commissionEarned)} USDT</code>`;
      lines.push(
        `<b>${startIndex + i + 1}. ${escapeHtml(displayName)}</b> — ${statusBadge}`,
        commissionLine,
      );
      if (i < pageData.items.length - 1) {
        lines.push('');
      }
    }
  }

  const kb = new InlineKeyboard();
  if (totalPages > 1) {
    if (safePage > 1) {
      kb.text('Prev', `ref:list:${safePage - 1}`);
    }
    if (safePage < totalPages) {
      kb.text('Next', `ref:list:${safePage + 1}`);
    }
    kb.row();
  }
  kb.text('Back', 'ref:home').text('Home', 'nav:home');

  await renderScreen(ctx, lines.join('\n'), kb);
}

export function registerAccountCallbacks(
  bot: Bot<CustomerBotContext>,
  deps: CustomerBotHandlerDeps,
): void {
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
        `${tgEmoji('⚠️')} Order not found.`,
        new InlineKeyboard().text('My Orders', 'orders:1').text('Home', 'nav:home'),
      );
      return;
    }
    const kb = new InlineKeyboard();
    if (
      order.invoiceEligible &&
      (order.status === OrderStatus.COMPLETED ||
        order.status === OrderStatus.PARTIALLY_REFUNDED)
    ) {
      kb.text('Send Screenshot', `ord:invoice:${order.id}`).row();
    }
    kb.text('My Orders', 'orders:1').text('Home', 'nav:home');
    await renderScreen(ctx, formatOrderDetailHtml(order), kb);
  });

  bot.callbackQuery(/^ord:invoice:([a-fA-F0-9]{24})$/, async (ctx) => {
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      await safeAnswerCallback(ctx);
      return;
    }
    try {
      const orderId = ctx.match[1]!;
      const { orderCode, buffer, hasDeliveredItems } =
        await deps.ordersService.generateOrderInvoicePng(orderId, user.id);
      await safeAnswerCallback(ctx, 'Sending invoice screenshot...');

      const chatId = ctx.chat?.id ?? ctx.from?.id;
      const oldMsgId = ctx.callbackQuery?.message?.message_id;
      if (!hasDeliveredItems && chatId !== undefined && typeof oldMsgId === 'number') {
        await ctx.api.deleteMessage(chatId, oldMsgId).catch(() => undefined);
      }

      const sent = await sendWithButtonIcons(
        new InlineKeyboard().text('My Orders', 'orders:1').text('Home', 'nav:home'),
        (reply_markup) =>
          ctx.replyWithPhoto(new InputFile(buffer, `invoice-${orderCode}.png`), {
            caption: `<b>ORDER DETAILS</b>\n<code>${escapeHtml(orderCode)}</code>`,
            parse_mode: 'HTML',
            reply_markup,
          }),
      );
      if (typeof sent?.message_id === 'number') {
        await deps.ordersService.setCustomerMessageId(orderId, sent.message_id);
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message.trim()
          ? err.message.trim().slice(0, 180)
          : 'Invoice screenshot is not available for this order.';
      await safeAnswerCallback(ctx, msg);
    }
  });

  bot.callbackQuery(/^ord:reply:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    const order = await findUserOrderById(deps.ordersService, user.id, ctx.match[1]!);
    if (!order || !order.awaitingCustomerInfo || !deps.manualFulfillmentService) {
      await renderScreen(
        ctx,
        'This order is no longer waiting for information. Your other orders are unchanged.',
        new InlineKeyboard().text('My Orders', 'orders:1').text('Home', 'nav:home'),
      );
      return;
    }
    setSessionState(ctx, {
      step: 'REPLYING_ORDER',
      pendingOrderReply: { orderId: order.id, orderCode: order.orderCode },
    });
    const renderedMessageId = await renderScreen(
      ctx,
      `<b>Reply for ${escapeHtml(order.orderCode)}</b>\n\nSend the requested information in a private message.`,
      new InlineKeyboard().text('Cancel', 'buy:cancel'),
    );
    if (typeof renderedMessageId === 'number') {
      await deps.ordersService.setCustomerMessageId(order.id, renderedMessageId);
    }
  });

  bot.callbackQuery(/^ord:qr_done:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    if (!deps.manualFulfillmentService) {
      await ctx.reply('QR confirmation is currently unavailable. Please contact Support.');
      return;
    }
    try {
      const res = await deps.manualFulfillmentService.handleCustomerQrScanDone(user.id, ctx.match[1]!);
      const caption = `<b>Scan confirmed — Order ${escapeHtml(res.orderLabel)}</b>\n\nWe notified our team that you scanned the QR code. Your top-up is now being completed.`;
      const kb = new InlineKeyboard().text('My Orders', 'orders:1').text('Home', 'nav:home');
      await sendWithButtonIcons(kb, (reply_markup) =>
        ctx.editMessageCaption({ caption, parse_mode: 'HTML', reply_markup }),
      ).catch(async () => {
          const oldMsgId = ctx.callbackQuery?.message?.message_id;
          const chatId = ctx.chat?.id ?? ctx.from?.id;
          if (typeof oldMsgId === 'number' && chatId !== undefined) {
            await ctx.api.deleteMessage(chatId, oldMsgId).catch(() => undefined);
          }
          const sent = await sendWithButtonIcons(kb, (reply_markup) =>
            ctx.reply(caption, { parse_mode: 'HTML', reply_markup }),
          );
          if (typeof sent?.message_id === 'number') {
            await deps.ordersService.setCustomerMessageId(ctx.match[1]!, sent.message_id);
          }
        });
    } catch {
      await ctx.reply('This order is no longer active for QR scan confirmation.');
    }
  });

  bot.callbackQuery(/^ord:qr_expired:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    if (!deps.manualFulfillmentService) {
      await ctx.reply('QR re-request is currently unavailable. Please contact Support.');
      return;
    }
    try {
      const res = await deps.manualFulfillmentService.handleCustomerQrExpired(user.id, ctx.match[1]!);
      const caption = `<b>New QR Requested — Order ${escapeHtml(res.orderLabel)}</b>\n\nOur team has been notified that the QR code expired. Please wait a moment for a fresh QR image.`;
      const kb = new InlineKeyboard().text('My Orders', 'orders:1').text('Home', 'nav:home');
      await sendWithButtonIcons(kb, (reply_markup) =>
        ctx.editMessageCaption({ caption, parse_mode: 'HTML', reply_markup }),
      ).catch(async () => {
          const oldMsgId = ctx.callbackQuery?.message?.message_id;
          const chatId = ctx.chat?.id ?? ctx.from?.id;
          if (typeof oldMsgId === 'number' && chatId !== undefined) {
            await ctx.api.deleteMessage(chatId, oldMsgId).catch(() => undefined);
          }
          const sent = await sendWithButtonIcons(kb, (reply_markup) =>
            ctx.reply(caption, { parse_mode: 'HTML', reply_markup }),
          );
          if (typeof sent?.message_id === 'number') {
            await deps.ordersService.setCustomerMessageId(ctx.match[1]!, sent.message_id);
          }
        });
    } catch {
      await ctx.reply('This order is no longer active for a new QR request.');
    }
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

  bot.callbackQuery(/^ref:list:(\d+)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    const requestedPage = Math.max(1, Number.parseInt(ctx.match[1]!, 10) || 1);
    await showMyReferralsScreen(ctx, deps, user, requestedPage);
  });
}
