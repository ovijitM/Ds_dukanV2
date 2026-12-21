import { CustomerInfoPromptType } from '@dsdukan/shared';
import { InlineKeyboard, MiddlewareFn } from 'grammy';
import { ManualFulfillmentService } from '../../fulfillment/manual-fulfillment.service';
import { FulfillmentGroupsService } from './fulfillment-groups.service';
import { OrderBotContext } from './order-bot.types';

export function createOrderBotUpdateHandler(
  manual: ManualFulfillmentService,
  fulfillmentGroups?: FulfillmentGroupsService,
): MiddlewareFn<OrderBotContext> {
  return async (ctx, next) => {
    // Auto-bind when an authorized Super Admin / Manager adds or promotes this Order Bot in a group
    const myMember = ctx.myChatMember;
    if (myMember && fulfillmentGroups && ctx.orderBotId) {
      const chat = myMember.chat;
      const isGroup = chat.type === 'group' || chat.type === 'supergroup';
      const newStatus = myMember.new_chat_member.status;
      const oldStatus = myMember.old_chat_member.status;
      const joinedOrPromoted =
        (newStatus === 'member' || newStatus === 'administrator') &&
        (oldStatus === 'left' || oldStatus === 'kicked' || (oldStatus === 'member' && newStatus === 'administrator'));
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
          await ctx.api.sendMessage(chat.id, res.html, { parse_mode: 'HTML' }).catch(() => undefined);
        }
        return;
      }
    }

    const startText = ctx.message?.text;
    const chat = ctx.chat;
    const isGroupMessage = Boolean(chat && (chat.type === 'group' || chat.type === 'supergroup'));

    if (isGroupMessage && startText && ctx.from && ctx.orderBotId && fulfillmentGroups) {
      const bindMatch = startText.trim().match(/^\/bind(?:@[A-Za-z0-9_]+)?(?:\s+([a-z0-9-]+))?$/i);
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
        return;
      }

      if (/^\/chatid(?:@[A-Za-z0-9_]+)?$/i.test(startText.trim())) {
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
        return;
      }
    }
    const startMatch = startText?.match(/^\/start(?:\s+cred_([a-fA-F0-9]{24}))?$/);
    if (startMatch?.[1] && ctx.from) {
      const result = await manual.handleCredentialDeepLinkStart(ctx.orderBotId, ctx.from.id.toString(), startMatch[1]);
      if (result.ok && result.html) await ctx.reply(result.html, { parse_mode: 'HTML' });
      else if (result.alert) await ctx.reply(result.alert);
      return;
    }

    const cleanupTemporaryGroupMessages = async (promptMessageId?: number | null): Promise<void> => {
      if (!isGroupMessage || !chat) return;
      const msgIds = [ctx.message?.message_id, promptMessageId].filter(
        (id): id is number => typeof id === 'number',
      );
      for (const id of msgIds) {
        await ctx.api.deleteMessage(chat.id, id).catch(() => undefined);
      }
    };

    const photoSizes = ctx.message?.photo;
    if (photoSizes && photoSizes.length > 0 && ctx.from && ctx.orderBotId) {
      const largestPhoto = photoSizes[photoSizes.length - 1];
      if (largestPhoto?.file_id) {
        const qrResult = await manual.handleOperatorQrPhotoFileId(
          ctx.orderBotId,
          ctx.from.id.toString(),
          largestPhoto.file_id,
        );
        if (qrResult) {
          await cleanupTemporaryGroupMessages(qrResult.promptMessageId);
          if (!isGroupMessage || !qrResult.ok) {
            await ctx.reply(qrResult.alert ?? 'QR code processed.');
          }
          return;
        }
      }
    }

    if (startText && !startText.startsWith('/') && ctx.from && ctx.orderBotId) {
      const failReasonResult = await manual.handleFailReasonText(
        ctx.orderBotId,
        ctx.from.id.toString(),
        startText,
      );
      if (failReasonResult) {
        await cleanupTemporaryGroupMessages(failReasonResult.promptMessageId);
        if (!isGroupMessage || !failReasonResult.ok) {
          await ctx.reply(failReasonResult.alert ?? 'Order failure processed.');
        }
        return;
      }

      const customResult = await manual.handleCustomPromptText(
        ctx.orderBotId,
        ctx.from.id.toString(),
        startText,
      );
      if (customResult) {
        await cleanupTemporaryGroupMessages(customResult.promptMessageId);
        if (!isGroupMessage || !customResult.ok) {
          await ctx.reply(customResult.alert ?? 'Customer prompt processed.');
        }
        return;
      }
    }

    const data = ctx.callbackQuery?.data;
    const from = ctx.callbackQuery?.from;
    if (!data || !from) return next();
    const parts = data.split(':');
    const botId = ctx.orderBotId;
    if (!botId) return next();
    const staffTgId = from.id.toString();
    const actor = from.username ? `@${from.username}` : from.first_name;
    const orderId = parts[2];
    if (!orderId) return next();
    let result: { ok: boolean; alert?: string; deepLink?: string } | undefined;

    if (parts[0] !== 'mord') return next();
    switch (parts[1]) {
      case 'claim':
        result = await manual.handleClaimCallback(botId, staffTgId, actor, orderId);
        break;
      case 'otp_menu': {
        const auth = await manual.verifyCallbackOrder(botId, staffTgId, orderId);
        if (!auth.ok) result = auth;
        else {
          await ctx.editMessageReplyMarkup({
            reply_markup: new InlineKeyboard()
              .text('Request OTP', `mord:otp_req:${orderId}:OTP`)
              .text('Request Credentials', `mord:otp_req:${orderId}:CREDENTIALS`).row()
              .text('Request Custom Info', `mord:otp_req:${orderId}:CUSTOM`)
              .text('Back', `mord:card_back:${orderId}`),
          });
          result = { ok: true, alert: 'Choose the information to request.' };
        }
        break;
      }
      case 'qr_send': {
        const started = await manual.beginQrPhotoUpload(botId, staffTgId, orderId);
        if (!started.ok) {
          result = started;
        } else {
          const sentPrompt = await ctx.reply(
            `Send the QR code image now for order <b>${started.orderLabel ?? orderId}</b> (reply to this message with a photo):`,
            {
              parse_mode: 'HTML',
              reply_markup: { force_reply: true, selective: true },
            },
          );
          if (typeof sentPrompt?.message_id === 'number') {
            await manual.setQrUploadPromptMessageId(botId, staffTgId, sentPrompt.message_id);
          }
          result = { ok: true, alert: 'Upload the QR screenshot in reply to the bot message.' };
        }
        break;
      }
      case 'otp_req': {
        const type = parts[3] as CustomerInfoPromptType;
        if (!Object.values(CustomerInfoPromptType).includes(type)) {
          result = { ok: false, alert: 'Invalid request type.' };
        } else if (type === CustomerInfoPromptType.CUSTOM) {
          const started = await manual.beginCustomInfoPrompt(botId, staffTgId, orderId);
          if (!started.ok) {
            result = started;
          } else {
            const sentPrompt = await ctx.reply(
              `Reply to this message with your custom question for order <b>${started.orderCode ?? orderId}</b>:`,
              {
                parse_mode: 'HTML',
                reply_markup: { force_reply: true, selective: true },
              },
            );
            if (typeof sentPrompt?.message_id === 'number') {
              await manual.setCustomPromptMessageId(botId, staffTgId, sentPrompt.message_id);
            }
            result = { ok: true, alert: 'Type your custom prompt in reply to the bot message.' };
          }
        } else {
          result = await manual.handleRequestInfoPreset(botId, staffTgId, orderId, type);
        }
        break;
      }
      case 'reassign_menu': {
        const listed = await manual.listReassignCandidates(botId, staffTgId, orderId);
        if (!listed.ok || !listed.candidates) {
          result = listed;
        } else if (listed.candidates.length === 0) {
          result = { ok: false, alert: 'No active whitelisted staff members available.' };
        } else {
          const kb = new InlineKeyboard();
          for (const staff of listed.candidates.slice(0, 12)) {
            kb.text(`${staff.name} (${staff.role})`, `mord:reassign_to:${orderId}:${staff.id}`).row();
          }
          kb.text('Back', `mord:card_back:${orderId}`);
          await ctx.editMessageReplyMarkup({ reply_markup: kb });
          result = { ok: true, alert: 'Select a staff member to reassign this order.' };
        }
        break;
      }
      case 'reassign_to': {
        const targetStaffId = parts[3];
        if (!targetStaffId) result = { ok: false, alert: 'Invalid target staff member.' };
        else result = await manual.handleForceReassignTelegram(botId, staffTgId, orderId, targetStaffId);
        break;
      }
      case 'card_back':
        result = await manual.restoreGroupCard(botId, staffTgId, orderId);
        break;
      case 'done':
        result = await manual.handleCompleteCallback(botId, staffTgId, orderId);
        break;
      case 'fail_wrong_uid':
        result = await manual.handleFailAndRefundCallback(
          botId,
          staffTgId,
          orderId,
          'Wrong UID / Account ID',
        );
        break;
      case 'fail_error':
        result = await manual.handleFailAndRefundCallback(
          botId,
          staffTgId,
          orderId,
          'Order processing error',
        );
        break;
      case 'fail_other': {
        const started = await manual.beginFailReasonPrompt(botId, staffTgId, orderId);
        if (!started.ok) {
          result = started;
        } else {
          const sentPrompt = await ctx.reply(
            `Reply to this message with the failure reason for order <b>${started.orderLabel ?? orderId}</b>:`,
            {
              parse_mode: 'HTML',
              reply_markup: { force_reply: true, selective: true },
            },
          );
          if (typeof sentPrompt?.message_id === 'number') {
            await manual.setFailReasonPromptMessageId(botId, staffTgId, sentPrompt.message_id);
          }
          result = { ok: true, alert: 'Type the failure reason in reply to the bot message.' };
        }
        break;
      }
      case 'fail':
        result = await manual.handleFailAndRefundCallback(botId, staffTgId, orderId);
        break;
      case 'release':
        result = await manual.handleReleaseCallback(botId, staffTgId, orderId);
        break;
      default:
        return next();
    }

    if (result.deepLink) {
      await ctx.answerCallbackQuery({ url: result.deepLink });
      return;
    }

    await ctx.answerCallbackQuery({
      ...(result.alert ? { text: result.alert } : {}),
      show_alert: Boolean(result.alert),
    });
  };
}
