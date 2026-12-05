import { CustomerInfoPromptType } from '@dsdukan/shared';
import { InlineKeyboard } from 'grammy';
import { MiddlewareFn } from 'grammy';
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
              .text('Request Custom Info', `mord:otp_req:${orderId}:CUSTOM`),
          });
          result = { ok: true, alert: 'Choose the information to request.' };
        }
        break;
      }
      case 'otp_req': {
        const type = parts[3] as CustomerInfoPromptType;
        if (!Object.values(CustomerInfoPromptType).includes(type)) result = { ok: false, alert: 'Invalid request type.' };
        else result = await manual.handleRequestInfoPreset(botId, staffTgId, orderId, type);
        break;
      }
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

    await ctx.answerCallbackQuery({
      ...(result.alert ? { text: result.alert } : {}),
      show_alert: Boolean(result.alert),
      ...(result.deepLink ? { url: result.deepLink } : {}),
    });
  };
}
