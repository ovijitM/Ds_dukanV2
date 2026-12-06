import { CustomerInfoPromptType } from '@dsdukan/shared';
import { InlineKeyboard, MiddlewareFn } from 'grammy';
import { ManualFulfillmentService } from '../../fulfillment/manual-fulfillment.service';
import { OrderBotContext } from './order-bot.types';

export function createOrderBotUpdateHandler(manual: ManualFulfillmentService): MiddlewareFn<OrderBotContext> {
  return async (ctx, next) => {
    const startText = ctx.message?.text;
    const startMatch = startText?.match(/^\/start(?:\s+cred_([a-fA-F0-9]{24}))?$/);
    if (startMatch?.[1] && ctx.from) {
      const result = await manual.handleCredentialDeepLinkStart(ctx.orderBotId, ctx.from.id.toString(), startMatch[1]);
      if (result.ok && result.html) await ctx.reply(result.html, { parse_mode: 'HTML' });
      else if (result.alert) await ctx.reply(result.alert);
      return;
    }

    if (startText && !startText.startsWith('/') && ctx.from && ctx.orderBotId) {
      const customResult = await manual.handleCustomPromptText(
        ctx.orderBotId,
        ctx.from.id.toString(),
        startText,
      );
      if (customResult) {
        await ctx.reply(customResult.alert ?? 'Customer prompt processed.');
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
              .text('⬅️ Back', `mord:card_back:${orderId}`),
          });
          result = { ok: true, alert: 'Choose the information to request.' };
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
            await ctx.reply(
              `✍️ Reply to this message with your custom question for order <b>${started.orderCode ?? orderId}</b>:`,
              {
                parse_mode: 'HTML',
                reply_markup: { force_reply: true, selective: true },
              },
            );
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
          kb.text('⬅️ Back', `mord:card_back:${orderId}`);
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
