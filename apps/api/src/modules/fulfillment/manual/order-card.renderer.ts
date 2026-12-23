import { OrderStatus } from '@dsdukan/shared';
import { InlineKeyboard } from 'grammy';
import type { GroupRoutingRule } from '../../bots/order-bots/groups';
import { escapeHtml } from '../../notifications/telegram-html.util';
import type { OrderDocument } from '../../orders/schemas/order.schema';
import type { OrderCardContext } from './manual-fulfillment.types';

const DIVIDER = '━━━━━━━━━━━━━━';

export function formatInputFieldLabel(key: string): string {
  const normalized = key.trim().toLowerCase();
  if (
    ['uid', 'player_id', 'game_uid', 'character_id', 'user_id', 'account_id'].includes(normalized)
  ) {
    return 'Game UID/ID';
  }
  if (['server_id', 'zone_id', 'server', 'zone'].includes(normalized)) {
    return 'Game Server ID';
  }
  if (normalized === 'region') {
    return 'Region';
  }
  if (['ign', 'in_game_name', 'player_name'].includes(normalized)) {
    return 'In-Game Name';
  }
  return key
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function isQrLoginProduct(slug: string, name: string): boolean {
  return /\bqr\b|login-qr|qr-login/i.test(`${slug} ${name}`);
}

export function extractRegionFromProductName(productName: string): string | null {
  const parenMatch = productName.match(/\(([^)]+)\)/);
  if (parenMatch?.[1]) {
    const candidate = parenMatch[1].trim();
    if (
      /myanmar|global|usa|malaysia|singapore|russia|philippines|indonesia|europe|brazil|uae|uk|eur|aud|sar|iraq|bd|sg|cn/i.test(
        candidate,
      )
    ) {
      return candidate.toUpperCase();
    }
  }
  const regionMatch = productName.match(
    /\b(Myanmar|Global\/USA|Malaysia\/Singapore|Russia|Philippines|Indonesia|Europe|Brazil|UAE|USA|UK|EUR|AUD|SAR|Iraq|BD|SG)\b/i,
  );
  return regionMatch?.[1] ? regionMatch[1].toUpperCase() : null;
}

export function orderDisplayNumber(order: OrderDocument): string {
  return order.orderCode;
}

export function statusBanner(order: OrderDocument): string {
  if (order.status === OrderStatus.QUEUED_MANUAL) return 'Order Queued';
  if (order.status === OrderStatus.COMPLETED) return 'Order Completed';
  if (order.status === OrderStatus.REJECTED_NO_REFUND) return 'Order Rejected';
  if (order.status === OrderStatus.PARTIALLY_REFUNDED) return 'Order Partially Refunded';
  if (order.status === OrderStatus.REFUNDED) return 'Order Refunded';
  if (order.status === OrderStatus.FAILED_PENDING_REFUND) return 'Failed — Pending Refund Review';
  if (order.qrStatus === 'QR_SENT') return 'QR Sent — Waiting for Scan';
  if (order.qrStatus === 'SCAN_DONE') return 'QR Scanned — Complete Top-Up';
  if (order.qrStatus === 'QR_EXPIRED') return 'QR Expired — Send New QR';
  if (order.awaitingCustomerInfo) return 'Waiting for Customer Reply';
  return 'Order Processing';
}

export function renderCredentialsHtml(
  orderCode: string,
  values: Record<string, string>,
  groupProfile?: GroupRoutingRule | null,
): string {
  if (groupProfile?.renderCredentialsDm) {
    return groupProfile.renderCredentialsDm(orderCode, values);
  }
  return [
    `<b>Private credentials for ${escapeHtml(orderCode)}</b>`,
    ...Object.entries(values).map(
      ([key, value]) => `${escapeHtml(key)}: <code>${escapeHtml(value)}</code>`,
    ),
  ].join('\n');
}

export function renderOrderCardHtml(
  order: OrderDocument,
  ctx: OrderCardContext,
  note?: string,
): string {
  if (ctx.groupProfile) {
    return ctx.groupProfile.renderCard(order, ctx, note);
  }
  const isTerminal =
    order.status === OrderStatus.COMPLETED ||
    order.status === OrderStatus.REFUNDED ||
    order.status === OrderStatus.PARTIALLY_REFUNDED ||
    order.status === OrderStatus.REJECTED_NO_REFUND;
  const processedBy = order.claimedByActorLabel
    ? order.claimedByActorLabel
    : order.claimedByOperatorTelegramId
      ? order.claimedByOperatorTelegramId
      : isTerminal
        ? 'Admin'
        : 'Waiting to claim';

  const lines: string[] = [
    `<b>${escapeHtml(ctx.groupName.toUpperCase())}</b>`,
    DIVIDER,
    `Order ID : <code>${escapeHtml(order.orderCode)}</code>`,
    `Order From : <code>${escapeHtml(ctx.customerLabel)}</code>`,
    `Processed By : <code>${escapeHtml(processedBy)}</code>`,
    '',
  ];

  const plainEntries = Object.entries(order.customerInputsPlain ?? {});
  let hasRegionField = false;
  for (const [key, value] of plainEntries) {
    const label = formatInputFieldLabel(key);
    if (label === 'Region') hasRegionField = true;
    lines.push(`${escapeHtml(label)} : <code>${escapeHtml(value)}</code>`);
  }

  const pkgLabel = order.quantity > 1 ? `${ctx.packageName} x${order.quantity}` : ctx.packageName;
  lines.push(`Package : <code>${escapeHtml(pkgLabel)}</code>`);

  if (!hasRegionField && ctx.regionLabel) {
    lines.push(`Region : <code>${escapeHtml(ctx.regionLabel)}</code>`);
  }

  const replies = (ctx.customerReplies ?? []).filter((r) => r.trim().length > 0);
  if (replies.length === 1) {
    lines.push(`Customer Reply : <code>${escapeHtml(replies[0]!)}</code>`);
  } else if (replies.length > 1) {
    replies.forEach((reply, idx) => {
      lines.push(`Customer Reply #${idx + 1} : <code>${escapeHtml(reply)}</code>`);
    });
  }

  lines.push('', `<b>Status:</b> ${escapeHtml(statusBanner(order))}`);

  const trimmedNote = note?.trim();
  if (trimmedNote && trimmedNote !== 'Waiting for customer reply.') {
    lines.push(`<i>${escapeHtml(trimmedNote)}</i>`);
  }
  return lines.join('\n');
}

export function buildClaimKeyboard(orderId: string): InlineKeyboard {
  return new InlineKeyboard().text('Claim Order', `mord:claim:${orderId}`);
}

export function buildActiveOrderKeyboard(
  order: OrderDocument,
  isQrLogin: boolean,
  credentialDeepLink?: string,
  groupProfile?: GroupRoutingRule | null,
): InlineKeyboard {
  if (groupProfile) {
    return groupProfile.buildActiveKeyboard(order, { credentialDeepLink });
  }
  const kb = new InlineKeyboard();
  if (credentialDeepLink) {
    kb.url('Open Bot DM for Credentials', credentialDeepLink).row();
  }
  if (isQrLogin) {
    const qrBtnLabel =
      order.qrStatus === 'QR_SENT' ||
      order.qrStatus === 'QR_EXPIRED' ||
      order.qrStatus === 'SCAN_DONE'
        ? 'Send New QR'
        : 'Send QR Code';
    kb.text(qrBtnLabel, `mord:qr_send:${order.id}`).row();
  }
  return kb
    .text('COMPLETED', `mord:done:${order.id}`)
    .text('WRONG UID', `mord:fail_wrong_uid:${order.id}`)
    .row()
    .text('ERROR', `mord:fail_error:${order.id}`)
    .text('OTHER REASON', `mord:fail_other:${order.id}`)
    .row()
    .text('Request OTP / Info', `mord:otp_menu:${order.id}`)
    .text('Release', `mord:release:${order.id}`)
    .row()
    .text('Reassign (Manager)', `mord:reassign_menu:${order.id}`);
}
