import { FulfillmentGroupsService } from '../fulfillment-groups.service';
import { OrderBotContext } from '../order-bot.types';

/**
 * Handles Telegram group membership events (`my_chat_member`) and binding commands (`/bind`, `/chatid`).
 * Returns `true` when the update was fully handled.
 */
export async function handleGroupBindingUpdate(
  ctx: OrderBotContext,
  fulfillmentGroups?: FulfillmentGroupsService,
): Promise<boolean> {
  if (!fulfillmentGroups || !ctx.orderBotId) {
    return false;
  }

  // Auto-bind when an authorized Super Admin / Manager adds or promotes this Order Bot in a group
  const myMember = ctx.myChatMember;
  if (myMember) {
    const chat = myMember.chat;
    const isGroup = chat.type === 'group' || chat.type === 'supergroup';
    const newStatus = myMember.new_chat_member.status;
    const oldStatus = myMember.old_chat_member.status;
    const joinedOrPromoted =
      (newStatus === 'member' || newStatus === 'administrator') &&
      (oldStatus === 'left' ||
        oldStatus === 'kicked' ||
        (oldStatus === 'member' && newStatus === 'administrator'));

    if (isGroup && joinedOrPromoted && 'title' in chat) {
      const res = await fulfillmentGroups.bindTelegramGroup({
        orderBotId: ctx.orderBotId,
        telegramChatId: String(chat.id),
        messageThreadId: null,
        chatTitle: chat.title,
        actorTelegramId: String(myMember.from.id),
        trigger: 'auto',
      });
      if (res.html) {
        await ctx.api
          .sendMessage(chat.id, res.html, { parse_mode: 'HTML' })
          .catch(() => undefined);
      }
      return true;
    }
  }

  const text = ctx.message?.text;
  const chat = ctx.chat;
  const isGroupMessage = Boolean(chat && (chat.type === 'group' || chat.type === 'supergroup'));
  if (!isGroupMessage || !text || !ctx.from) {
    return false;
  }

  const trimmed = text.trim();
  const bindMatch = trimmed.match(/^\/bind(?:@[A-Za-z0-9_]+)?(?:\s+([a-z0-9-]+))?$/i);
  if (bindMatch) {
    const threadId = ctx.message?.is_topic_message ? (ctx.message.message_thread_id ?? null) : null;
    const chatTitle = 'title' in chat! && typeof chat!.title === 'string' ? chat!.title : '';
    const res = await fulfillmentGroups.bindTelegramGroup({
      orderBotId: ctx.orderBotId,
      telegramChatId: String(chat!.id),
      messageThreadId: threadId,
      chatTitle,
      actorTelegramId: String(ctx.from.id),
      explicitSlug: bindMatch[1] ?? null,
      trigger: 'command',
    });
    if (res.html) {
      await ctx.reply(res.html, {
        parse_mode: 'HTML',
        ...(threadId ? { message_thread_id: threadId } : {}),
      });
    }
    return true;
  }

  if (/^\/chatid(?:@[A-Za-z0-9_]+)?$/i.test(trimmed)) {
    const threadId = ctx.message?.is_topic_message ? (ctx.message.message_thread_id ?? null) : null;
    const chatTitle = 'title' in chat! && typeof chat!.title === 'string' ? chat!.title : '';
    const res = await fulfillmentGroups.describeTelegramGroup({
      orderBotId: ctx.orderBotId,
      telegramChatId: String(chat!.id),
      messageThreadId: threadId,
      chatTitle,
      actorTelegramId: String(ctx.from.id),
    });
    if (res.html) {
      await ctx.reply(res.html, {
        parse_mode: 'HTML',
        ...(threadId ? { message_thread_id: threadId } : {}),
      });
    }
    return true;
  }

  return false;
}
