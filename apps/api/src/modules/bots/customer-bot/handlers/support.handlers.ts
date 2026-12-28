import { tgEmoji } from '../../../notifications/custom-emojis';
import { TicketAttachmentDto, TicketTopic } from '@dsdukan/shared';
import { ConflictException } from '@nestjs/common';
import { Bot, InlineKeyboard } from 'grammy';
import { escapeHtml } from '../../../notifications/telegram-html.util';
import { SupportService } from '../../../support/support.service';
import { UserView } from '../../../users/users.service';
import { CustomerBotContext } from '../customer-bot.context';
import { CustomerBotHandlerDeps } from './types';
import {
  ensureUser,
  guardNotBlocked,
  homeOnlyKeyboard,
  renderScreen,
  resetSession,
  safeAnswerCallback,
  setSessionState,
  supportHomeKeyboard,
} from './ui.helpers';

const SUPPORT_ADMIN_USERNAME = '@dssupportadmin';
const SUPPORT_ADMIN_URL = 'https://t.me/dssupportadmin';

function supportTicketHtml(
  ticket: Awaited<ReturnType<SupportService['getUserTicketById']>>,
): string {
  const lines = [
    `${tgEmoji('🛟')} <b>${escapeHtml(ticket.ticketCode)}</b> · ${escapeHtml(ticket.status)}`,
    `Topic: ${escapeHtml(ticket.topic)}`,
    '',
  ];
  for (const message of ticket.messages) {
    lines.push(
      `<b>${message.senderType === 'CUSTOMER' ? 'You' : 'Support'}:</b> ${escapeHtml(message.text) || '(attachment)'}`,
    );
    for (const attachment of message.attachments) {
      lines.push(`${tgEmoji('📎')} ${escapeHtml(attachment.fileName)}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export async function handleSupportInput(
  ctx: CustomerBotContext,
  deps: CustomerBotHandlerDeps,
  user: UserView,
  text: string,
  attachments: TicketAttachmentDto[],
): Promise<void> {
  const pending = ctx.session.pendingSupport;
  if (!pending || !deps.supportService) {
    resetSession(ctx);
    await renderScreen(ctx, 'Support is temporarily unavailable.', homeOnlyKeyboard(), {
      forceNewMessage: true,
    });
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
      await renderScreen(
        ctx,
        [
          `${tgEmoji('✅')} Ticket <code>${escapeHtml(ticket.ticketCode)}</code> was created.`,
          '',
          `💬 You can also contact our support admin directly: <b>${SUPPORT_ADMIN_USERNAME}</b>`,
        ].join('\n'),
        new InlineKeyboard()
          .url('💬 Message Support Admin', SUPPORT_ADMIN_URL)
          .row()
          .text('My Tickets', 'support:tickets:1')
          .text('Home', 'nav:home'),
        { forceNewMessage: true },
      );
      return;
    }
    if (pending.step === 'REPLY' && pending.ticketId) {
      const ticket = await deps.supportService.appendCustomerReply(user.id, pending.ticketId, {
        text: text.trim(),
        attachments,
      });
      resetSession(ctx);
      await renderScreen(
        ctx,
        `${tgEmoji('✅')} Reply added to <code>${escapeHtml(ticket.ticketCode)}</code>.`,
        new InlineKeyboard().text('My Tickets', 'support:tickets:1').text('Home', 'nav:home'),
        { forceNewMessage: true },
      );
      return;
    }
  } catch (error) {
    resetSession(ctx);
    const message =
      error instanceof ConflictException
        ? 'You already have three open tickets. Close or resolve one before opening another.'
        : 'Your support message could not be sent. Please try again.';
    await renderScreen(ctx, message, supportHomeKeyboard(), { forceNewMessage: true });
    return;
  }
  resetSession(ctx);
}

export function registerSupportCallbacks(
  bot: Bot<CustomerBotContext>,
  deps: CustomerBotHandlerDeps,
): void {
  bot.callbackQuery('support:home', async (ctx) => {
    await safeAnswerCallback(ctx);
    resetSession(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    await renderScreen(
      ctx,
      `${tgEmoji('🛟')} <b>Customer Support</b>\n\nCreate a ticket or review your recent conversations.`,
      supportHomeKeyboard(),
    );
  });

  bot.callbackQuery('support:new', async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    setSessionState(ctx, { pendingSupport: { step: 'TOPIC' } });
    const keyboard = new InlineKeyboard();
    for (const topic of Object.values(TicketTopic)) {
      keyboard.text(topic.replace('_', ' '), `support:topic:${topic}`).row();
    }
    keyboard.text('Cancel', 'support:home');
    await renderScreen(ctx, 'Choose a topic for your support ticket:', keyboard);
  });

  bot.callbackQuery(
    /^support:topic:(ORDER|DEPOSIT|WALLET|DELIVERY|FAILED_TX|OTHER)$/,
    async (ctx) => {
      await safeAnswerCallback(ctx);
      const user = await ensureUser(ctx, deps);
      if (!user || !(await guardNotBlocked(ctx, user))) return;
      const topic = ctx.match[1]! as TicketTopic;
      ctx.session.pendingSupport = { step: 'LINK_KIND', topic };
      const keyboard = new InlineKeyboard()
        .text('Link an Order', 'support:link:orders')
        .row()
        .text('Link a Deposit', 'support:link:deposits')
        .row()
        .text('Skip Link', 'support:link:skip');
      await renderScreen(ctx, 'Would you like to link one recent order or deposit?', keyboard);
    },
  );

  bot.callbackQuery('support:link:orders', async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    const orders = await deps.ordersService.listByUser(user.id, 1, 5);
    const keyboard = new InlineKeyboard();
    for (const order of orders.items) {
      keyboard.text(`${order.orderCode} · ${order.status}`, `support:link:order:${order.id}`).row();
    }
    keyboard.text('Skip Link', 'support:link:skip');
    await renderScreen(ctx, 'Select a recent order to attach:', keyboard);
  });

  bot.callbackQuery('support:link:deposits', async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user))) return;
    const deposits = await deps.paymentsService.listUserDeposits(user.id, 1, 5);
    const keyboard = new InlineKeyboard();
    for (const deposit of deposits.items) {
      keyboard
        .text(`${deposit.depositCode} · ${deposit.status}`, `support:link:deposit:${deposit.id}`)
        .row();
    }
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
      ...(ctx.match[1] === 'order'
        ? { relatedOrderId: ctx.match[2]! }
        : { relatedDepositId: ctx.match[2]! }),
    };
    await renderScreen(ctx, 'Send your message, or attach a photo or document.');
  });

  bot.callbackQuery(/^support:tickets:(\d+)$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user)) || !deps.supportService) return;
    const page = await deps.supportService.listUserTickets(user.id, Number(ctx.match[1]) || 1, 5);
    const keyboard = new InlineKeyboard();
    for (const ticket of page.items) {
      keyboard.text(`${ticket.ticketCode} · ${ticket.status}`, `support:view:${ticket.id}`).row();
    }
    keyboard.text('New Ticket', 'support:new').row().text('Home', 'support:home');
    await renderScreen(
      ctx,
      page.items.length ? `${tgEmoji('🎫')} <b>Your support tickets</b>` : 'You have no support tickets yet.',
      keyboard,
    );
  });

  bot.callbackQuery(/^support:view:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user)) || !deps.supportService) return;
    const ticket = await deps.supportService.getUserTicketById(user.id, ctx.match[1]!);
    const keyboard = new InlineKeyboard();
    if (ticket.status === 'OPEN' || ticket.status === 'IN_PROGRESS') {
      keyboard.text('Reply', `support:reply:${ticket.id}`).row();
    }
    keyboard.text('My Tickets', 'support:tickets:1').text('Home', 'nav:home');
    await renderScreen(ctx, supportTicketHtml(ticket), keyboard);
  });

  bot.callbackQuery(/^support:reply:([a-fA-F0-9]{24})$/, async (ctx) => {
    await safeAnswerCallback(ctx);
    const user = await ensureUser(ctx, deps);
    if (!user || !(await guardNotBlocked(ctx, user)) || !deps.supportService) return;
    setSessionState(ctx, {
      step: 'SUPPORT_REPLY',
      pendingSupport: { step: 'REPLY', ticketId: ctx.match[1]! },
    });
    await renderScreen(ctx, 'Send a reply to support, or attach a photo or document.');
  });
}
