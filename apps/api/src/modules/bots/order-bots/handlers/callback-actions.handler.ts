import { CustomerInfoPromptType } from '@dsdukan/shared';
import { InlineKeyboard } from 'grammy';
import { ManualFulfillmentService } from '../../../fulfillment/manual-fulfillment.service';
import { OrderBotContext } from '../order-bot.types';

/**
 * Handles all `mord:*` inline keyboard callbacks on manual fulfillment group order cards.
 * Returns `true` when the callback was recognized and handled.
 */
export async function handleOrderCardCallback(
  ctx: OrderBotContext,
  manual: ManualFulfillmentService,
): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  const from = ctx.callbackQuery?.from;
  const botId = ctx.orderBotId;
  if (!data || !from || !botId) {
    return false;
  }

  const parts = data.split(':');
  if (parts[0] !== 'mord') {
    return false;
  }

  const orderId = parts[2];
  if (!orderId) {
    return false;
  }

  const staffTgId = from.id.toString();
  const actor = from.username ? `@${from.username}` : from.first_name;
  let result: { ok: boolean; alert?: string; deepLink?: string } | undefined;

  switch (parts[1]) {
    case 'claim':
      result = await manual.handleClaimCallback(botId, staffTgId, actor, orderId);
      break;

    case 'otp_direct':
      result = await manual.handleDirectOtpRequest(botId, staffTgId, orderId, false);
      break;

    case 'otp_resend':
      result = await manual.handleDirectOtpRequest(botId, staffTgId, orderId, true);
      break;

    case 'otp_menu': {
      const auth = await manual.verifyCallbackOrder(botId, staffTgId, orderId);
      if (!auth.ok) {
        result = auth;
      } else {
        await ctx.editMessageReplyMarkup({
          reply_markup: new InlineKeyboard()
            .text('Request OTP', `mord:otp_req:${orderId}:OTP`)
            .text('Request Credentials', `mord:otp_req:${orderId}:CREDENTIALS`)
            .row()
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
        const threadId = ctx.callbackQuery?.message?.message_thread_id;
        const sentPrompt = await ctx.reply(
          `Send the QR code image now for order <b>${started.orderLabel ?? orderId}</b> (reply to this message with a photo):`,
          {
            parse_mode: 'HTML',
            reply_markup: { force_reply: true, selective: true },
            ...(typeof threadId === 'number' ? { message_thread_id: threadId } : {}),
          },
        );
        if (typeof sentPrompt?.message_id === 'number') {
          await manual.setQrUploadPromptMessageId(botId, staffTgId, sentPrompt.message_id, ctx.chat?.id);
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
          const threadId = ctx.callbackQuery?.message?.message_thread_id;
          const sentPrompt = await ctx.reply(
            `Reply to this message with your custom question for order <b>${started.orderCode ?? orderId}</b>:`,
            {
              parse_mode: 'HTML',
              reply_markup: { force_reply: true, selective: true },
              ...(typeof threadId === 'number' ? { message_thread_id: threadId } : {}),
            },
          );
          if (typeof sentPrompt?.message_id === 'number') {
            await manual.setCustomPromptMessageId(botId, staffTgId, sentPrompt.message_id, ctx.chat?.id);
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
      result = await manual.handleGroupFailureAction(botId, staffTgId, orderId, 'wrong_input');
      break;

    case 'fail_error':
      result = await manual.handleGroupFailureAction(botId, staffTgId, orderId, 'error');
      break;

    case 'fail_price':
      result = await manual.handleGroupFailureAction(botId, staffTgId, orderId, 'price_higher');
      break;

    case 'fail_scan':
      result = await manual.handleGroupFailureAction(botId, staffTgId, orderId, 'scan_failed');
      break;

    case 'fail_other': {
      const started = await manual.beginFailReasonPrompt(botId, staffTgId, orderId);
      if (!started.ok) {
        result = started;
      } else {
        const threadId = ctx.callbackQuery?.message?.message_thread_id;
        const sentPrompt = await ctx.reply(
          `Reply to this message with the failure reason for order <b>${started.orderLabel ?? orderId}</b>:`,
          {
            parse_mode: 'HTML',
            reply_markup: { force_reply: true, selective: true },
            ...(typeof threadId === 'number' ? { message_thread_id: threadId } : {}),
          },
        );
        if (typeof sentPrompt?.message_id === 'number') {
          await manual.setFailReasonPromptMessageId(botId, staffTgId, sentPrompt.message_id, ctx.chat?.id);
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
      return false;
  }

  if (result.deepLink) {
    await ctx.answerCallbackQuery({ url: result.deepLink });
    return true;
  }

  await ctx.answerCallbackQuery({
    ...(result.alert ? { text: result.alert } : {}),
    show_alert: Boolean(result.alert),
  });
  return true;
}
