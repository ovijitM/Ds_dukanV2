import { ManualFulfillmentService } from '../../../fulfillment/manual-fulfillment.service';
import { OrderBotContext } from '../order-bot.types';

async function cleanupTemporaryGroupMessages(
  ctx: OrderBotContext,
  promptMessageId?: number | null,
): Promise<void> {
  const chat = ctx.chat;
  const isGroupMessage = Boolean(chat && (chat.type === 'group' || chat.type === 'supergroup'));
  if (!isGroupMessage || !chat) return;
  const msgIds = [ctx.message?.message_id, promptMessageId].filter(
    (id): id is number => typeof id === 'number',
  );
  for (const id of msgIds) {
    await ctx.api.deleteMessage(chat.id, id).catch(() => undefined);
  }
}

/**
 * Handles staff private credential deep-links, QR screenshot uploads, custom failure reasons,
 * and custom OTP/info prompts. Returns `true` when the update was handled.
 */
export async function handleStaffMessageUpdate(
  ctx: OrderBotContext,
  manual: ManualFulfillmentService,
): Promise<boolean> {
  if (!ctx.from || !ctx.orderBotId) {
    return false;
  }

  const chat = ctx.chat;
  const isGroupMessage = Boolean(chat && (chat.type === 'group' || chat.type === 'supergroup'));
  const staffTgId = ctx.from.id.toString();
  const text = ctx.message?.text;

  // Deep-link credential retrieval in Order Bot DM (/start cred_<orderId>)
  const startMatch = text?.match(/^\/start(?:\s+cred_([a-fA-F0-9]{24}))?$/);
  if (startMatch?.[1]) {
    const result = await manual.handleCredentialDeepLinkStart(
      ctx.orderBotId,
      staffTgId,
      startMatch[1],
    );
    if (result.ok && result.html) await ctx.reply(result.html, { parse_mode: 'HTML' });
    else if (result.alert) await ctx.reply(result.alert);
    return true;
  }

  // Staff QR screenshot photo upload for multi-step QR login orders
  const photoSizes = ctx.message?.photo;
  if (photoSizes && photoSizes.length > 0) {
    const largestPhoto = photoSizes[photoSizes.length - 1];
    if (largestPhoto?.file_id) {
      const qrResult = await manual.handleOperatorQrPhotoFileId(
        ctx.orderBotId,
        staffTgId,
        largestPhoto.file_id,
      );
      if (qrResult) {
        await cleanupTemporaryGroupMessages(ctx, qrResult.promptMessageId);
        if (!isGroupMessage || !qrResult.ok) {
          await ctx.reply(qrResult.alert ?? 'QR code processed.');
        }
        return true;
      }
    }
  }

  // Staff text replies for OTHER REASON failure or CUSTOM OTP/info prompts
  if (text && !text.startsWith('/')) {
    const failReasonResult = await manual.handleFailReasonText(ctx.orderBotId, staffTgId, text);
    if (failReasonResult) {
      await cleanupTemporaryGroupMessages(ctx, failReasonResult.promptMessageId);
      if (!isGroupMessage || !failReasonResult.ok) {
        await ctx.reply(failReasonResult.alert ?? 'Order failure processed.');
      }
      return true;
    }

    const customResult = await manual.handleCustomPromptText(ctx.orderBotId, staffTgId, text);
    if (customResult) {
      await cleanupTemporaryGroupMessages(ctx, customResult.promptMessageId);
      if (!isGroupMessage || !customResult.ok) {
        await ctx.reply(customResult.alert ?? 'Customer prompt processed.');
      }
      return true;
    }
  }

  return false;
}
