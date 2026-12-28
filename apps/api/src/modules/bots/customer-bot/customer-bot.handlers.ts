import { tgEmoji } from '../../notifications/custom-emojis';
import { TicketAttachmentDto } from '@dsdukan/shared';
import { NotFoundException } from '@nestjs/common';
import { Bot, InlineKeyboard } from 'grammy';
import { escapeHtml } from '../../notifications/telegram-html.util';
import { CustomerBotContext } from './customer-bot.context';
import {
  registerAccountCallbacks,
  showOrdersPageScreen,
  showReferralHomeScreen,
  showWalletHomeScreen,
} from './handlers/account.handlers';
import {
  handleCatalogSearchQuery,
  handleNicknameCheckInput,
  registerCatalogCallbacks,
  showCatalogRoot,
  showCategoryPage,
  showNicknameCheckMenu,
  showProductDetail,
  showSearchPrompt,
} from './handlers/catalog.handlers';
import { advanceInputStep, registerCheckoutCallbacks } from './handlers/checkout.handlers';
import { handleSupportInput, registerSupportCallbacks } from './handlers/support.handlers';
import {
  handleTopupTextInput,
  registerTopupCallbacks,
  showTopupHome,
} from './handlers/topup.handlers';
import { CustomerBotHandlerDeps } from './handlers/types';
import {
  buildPersistentMenuMarkup,
  checkChannelSubscription,
  ensureUser,
  guardNotBlocked,
  homeMenuKeyboard,
  matchPersistentMenuAction,
  renderScreen,
  resetSession,
  safeAnswerCallback,
  sendPersistentMenuDock,
  showChannelJoinGate,
  showHomeScreen,
  supportHomeKeyboard,
} from './handlers/ui.helpers';

export { buildPersistentMenuMarkup };
export type { CustomerBotHandlerDeps };

/** Registers all Main Customer Bot commands, callback queries, and Redis FSM handlers. */
export function registerCustomerBotHandlers(
  bot: Bot<CustomerBotContext>,
  deps: CustomerBotHandlerDeps,
): void {
  // Force-join channel gate: blocks all bot activity (except /start & channel:verify) until subscribed
  bot.use(async (ctx, next) => {
    const channel = deps.requiredChannel;
    if (!channel?.enabled || !ctx.from) {
      await next();
      return;
    }

    const text = ctx.message?.text?.trim() ?? '';
    const isStartCommand = /^\/start(?:@[A-Za-z0-9_]+)?(?:\s|$)/i.test(text);
    const isVerifyCallback = ctx.callbackQuery?.data === 'channel:verify';
    if (isStartCommand || isVerifyCallback) {
      await next();
      return;
    }

    const subscribed = await checkChannelSubscription(ctx, channel);
    if (!subscribed) {
      if (ctx.callbackQuery) {
        await safeAnswerCallback(
          ctx,
          `Please join ${channel.label || channel.chatId} first to continue.`,
        );
      }
      await showChannelJoinGate(ctx, channel, {
        forceNewMessage: !ctx.callbackQuery,
      });
      return;
    }

    await next();
  });

  bot.callbackQuery('channel:verify', async (ctx) => {
    const channel = deps.requiredChannel;
    if (!ctx.from) {
      await safeAnswerCallback(ctx);
      return;
    }

    if (channel?.enabled) {
      const subscribed = await checkChannelSubscription(ctx, channel, { bypassCache: true });
      if (!subscribed) {
        await ctx
          .answerCallbackQuery({
            text: `❌ Please join ${channel.label || channel.chatId} first, then tap "I've Joined" again.`,
            show_alert: true,
          })
          .catch(() => undefined);
        await showChannelJoinGate(ctx, channel);
        return;
      }
    }

    await safeAnswerCallback(ctx, '✅ Verified! Welcome to DS Dukan Pro.');
    const referralApplied = Boolean(ctx.session?.pendingReferralApplied);
    const gateMessageId = ctx.callbackQuery?.message?.message_id;
    const chatId = ctx.chat?.id ?? ctx.from.id;
    resetSession(ctx, { clearActiveMessage: true });

    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    if (typeof gateMessageId === 'number') {
      await ctx.api.deleteMessage(chatId, gateMessageId).catch(() => undefined);
    }
    await sendPersistentMenuDock(ctx);
    await showHomeScreen(ctx, user, referralApplied, { forceNewMessage: true });
  });

  bot.command('start', async (ctx) => {
    if (!ctx.from) {
      return;
    }
    resetSession(ctx, { clearActiveMessage: true });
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

    const channel = deps.requiredChannel;
    if (channel?.enabled) {
      const subscribed = await checkChannelSubscription(ctx, channel, { bypassCache: true });
      if (!subscribed) {
        ctx.session.pendingReferralApplied = result.referralApplied;
        await showChannelJoinGate(ctx, channel, { forceNewMessage: true });
        return;
      }
    }

    await sendPersistentMenuDock(ctx);
    await showHomeScreen(ctx, result.user, result.referralApplied);
  });

  bot.command(['menu', 'home'], async (ctx) => {
    resetSession(ctx, { clearActiveMessage: true });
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
    await renderScreen(
      ctx,
      `${tgEmoji('🛟')} <b>Customer Support</b>\n\nCreate a ticket or review your recent conversations.`,
      supportHomeKeyboard(),
    );
  });

  bot.command('cancel', async (ctx) => {
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) {
      return;
    }
    await renderScreen(ctx, `${tgEmoji('❌')} Current action cancelled.`, homeMenuKeyboard());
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

  registerCatalogCallbacks(bot, deps);
  registerCheckoutCallbacks(bot, deps);
  registerAccountCallbacks(bot, deps);
  registerSupportCallbacks(bot, deps);
  registerTopupCallbacks(bot, deps);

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
        case 'pubg_auto': {
          const allProducts = await deps.productsService.findAll();
          const pubgAuto = allProducts.find(
            (p) => p.isActive && p.slug === 'pubg-auto-top-up',
          );
          if (pubgAuto) {
            await showProductDetail(ctx, deps, pubgAuto.id);
          } else {
            await showCatalogRoot(ctx, deps, user);
          }
          return;
        }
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
            `${tgEmoji('🛟')} <b>Customer Support</b>\n\nCreate a ticket or review your recent conversations.`,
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
        const reply = await deps.manualFulfillmentService.submitCustomerInfoReply(
          user.id,
          pending.orderId,
          ctx.message.text,
        );
        const renderedMessageId = await renderScreen(
          ctx,
          `${tgEmoji('✅')} Your reply was sent to the operator for <code>${escapeHtml(reply.orderCode)}</code>.`,
          new InlineKeyboard().text('My Orders', 'orders:1').text('Home', 'nav:home'),
          { forceNewMessage: true },
        );
        if (typeof renderedMessageId === 'number') {
          await deps.ordersService.setCustomerMessageId(pending.orderId, renderedMessageId);
        }
        resetSession(ctx, { clearActiveMessage: true });
      } catch (error) {
        const renderedMessageId = await renderScreen(
          ctx,
          error instanceof NotFoundException
            ? 'This order is no longer waiting for information.'
            : 'Your reply could not be sent. Please contact support.',
          new InlineKeyboard().text('Support', 'support:home').text('Home', 'nav:home'),
          { forceNewMessage: true },
        );
        if (typeof renderedMessageId === 'number') {
          await deps.ordersService.setCustomerMessageId(pending.orderId, renderedMessageId);
        }
        resetSession(ctx, { clearActiveMessage: true });
      }
      return;
    }

    if (
      ctx.session.pendingSupport &&
      ['MESSAGE', 'REPLY'].includes(ctx.session.pendingSupport.step)
    ) {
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
        `${tgEmoji('ℹ️')} Please tap <b>Confirm Order</b> or <b>Cancel</b> on the confirmation message.`,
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
        ctx.session.step === 'TOPUP_BEP20_SENDER_ADDRESS' ||
        ctx.session.step === 'TOPUP_BEP20_TX_HASH')
    ) {
      await handleTopupTextInput(ctx, deps, user, ctx.message.text);
      return;
    }

    await renderScreen(
      ctx,
      `${tgEmoji('👋')} Use /start or tap a button below to open the storefront.`,
      homeMenuKeyboard(),
      { forceNewMessage: true },
    );
  });

  bot.on(['message:photo', 'message:document'], async (ctx) => {
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    if (
      !ctx.session.pendingSupport ||
      !['MESSAGE', 'REPLY'].includes(ctx.session.pendingSupport.step)
    ) {
      await renderScreen(
        ctx,
        'Use Customer Support to attach a file to a ticket.',
        supportHomeKeyboard(),
        { forceNewMessage: true },
      );
      return;
    }
    const message = ctx.message;
    let attachment: TicketAttachmentDto | undefined;
    if ('photo' in message && message.photo?.length) {
      const photo = message.photo[message.photo.length - 1]!;
      attachment = {
        telegramFileId: photo.file_id,
        mimeType: 'image/jpeg',
        fileName: `photo-${photo.file_unique_id}.jpg`,
        mediaType: 'PHOTO',
      };
    } else if ('document' in message && message.document) {
      const document = message.document;
      attachment = {
        telegramFileId: document.file_id,
        mimeType: document.mime_type ?? 'application/octet-stream',
        fileName: document.file_name ?? `document-${document.file_unique_id}`,
        mediaType: 'DOCUMENT',
      };
    }
    if (attachment) {
      await handleSupportInput(
        ctx,
        deps,
        user,
        ('caption' in message ? message.caption : undefined) ?? '',
        [attachment],
      );
    }
  });
}
