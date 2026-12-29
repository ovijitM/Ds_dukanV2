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

  // Staff text messages/replies for reply-only groups (e.g. PUBG CN Web: "1" claim, "+10"/"done" complete, "can't" cancel),
  // OTHER REASON failure, or CUSTOM OTP/info prompts
  if (text && !text.startsWith('/')) {
    const replyToMessageId =
      typeof ctx.message?.reply_to_message?.message_id === 'number'
        ? ctx.message.reply_to_message.message_id
        : null;
    const messageThreadId =
      typeof ctx.message?.message_thread_id === 'number'
        ? ctx.message.message_thread_id
        : null;
    if (isGroupMessage && chat) {
      const actorLabel = ctx.from.username
        ? `@${ctx.from.username}`
        : [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ').trim() || staffTgId;
      const replyResult = await manual.handleGroupOrderReply(
        ctx.orderBotId,
        String(chat.id),
        replyToMessageId,
        staffTgId,
        actorLabel,
        text,
        messageThreadId,
      );
      if (replyResult) {
        if (replyResult.alert) {
          await ctx
            .reply(replyResult.ok ? `✅ ${replyResult.alert}` : `⚠️ ${replyResult.alert}`, {
              reply_parameters: ctx.message?.message_id
                ? { message_id: ctx.message.message_id }
                : undefined,
            })
            .catch(() => undefined);
        }
        return true;
      }
    }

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
