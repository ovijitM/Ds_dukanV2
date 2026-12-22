import { OrderStatus } from '@dsdukan/shared';
import { InlineKeyboard } from 'grammy';
import { escapeHtml } from '../../notifications/telegram-html.util';
import type { OrderDocument } from '../../orders/schemas/order.schema';
import type { OrderCardContext } from './manual-fulfillment.types';

const DIVIDER = '━━━━━━━━━━━━━━';

export function formatInputFieldLabel(key: string): string {
  const normalized = key.trim().toLowerCase();
  if (
    ['uid', 'player_id', 'game_uid', 'character_id', 'user_id', 'account_id'].includes(normalized)
  ) {
    return 'GAME UID/ID';
  }
  if (['server_id', 'zone_id', 'server', 'zone'].includes(normalized)) {
    return 'GAME SERVER ID';
  }
  if (normalized === 'region') {
    return 'REGION';
  }
  if (['ign', 'in_game_name', 'player_name'].includes(normalized)) {
    return 'IN-GAME NAME';
  }
  return key.replace(/[_-]+/g, ' ').trim().toUpperCase();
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
  return order.globalOrderNumber ? `#${order.globalOrderNumber}` : `#${order.orderCode}`;
}

export function statusBanner(order: OrderDocument): string {
  if (order.status === OrderStatus.QUEUED_MANUAL) return 'NEW ORDER';
  if (order.status === OrderStatus.COMPLETED) return 'ORDER COMPLETED';
  if (order.status === OrderStatus.REJECTED_NO_REFUND) return 'ORDER REJECTED';
  if (order.status === OrderStatus.PARTIALLY_REFUNDED) return 'ORDER PARTIALLY REFUNDED';
  if (
    order.status === OrderStatus.REFUNDED ||
    order.status === OrderStatus.FAILED_PENDING_REFUND
  ) {
    return 'ORDER FAILED';
  }
  if (order.qrStatus === 'QR_SENT') return 'QR SENT — WAITING FOR SCAN';
  if (order.qrStatus === 'SCAN_DONE') return 'QR SCANNED — COMPLETE TOP-UP';
  if (order.qrStatus === 'QR_EXPIRED') return 'QR EXPIRED — SEND NEW QR';
  return 'ORDER PROCESSING';
}

export function renderCredentialsHtml(orderCode: string, values: Record<string, string>): string {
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
  const productOrderNum = String(order.productDailyOrderNumber ?? 1).padStart(2, '0');
  const totalOrderNum = orderDisplayNumber(order);
  const isTerminal =
    order.status === OrderStatus.COMPLETED ||
    order.status === OrderStatus.REFUNDED ||
    order.status === OrderStatus.PARTIALLY_REFUNDED ||
    order.status === OrderStatus.REJECTED_NO_REFUND;
  const processingBy = order.claimedByActorLabel
    ? `By ${order.claimedByActorLabel}`
    : order.claimedByOperatorTelegramId
      ? `By ${order.claimedByOperatorTelegramId}`
      : isTerminal
        ? 'By Admin'
        : 'Waiting to claim';

  const lines: string[] = [
    `<b>${escapeHtml(ctx.groupName.toUpperCase())}</b>`,
    `<b>${escapeHtml(statusBanner(order))}</b>`,
    DIVIDER,
    `PRODUCT ORDER NUMBER : <code>${escapeHtml(productOrderNum)}</code>`,
    `ALL TOTAL ORDER NUMBER : <code>${escapeHtml(totalOrderNum)}</code>`,
    `ORDER FROM : <code>${escapeHtml(ctx.customerLabel)}</code>`,
    `ORDER PROCESSING : <code>${escapeHtml(processingBy)}</code>`,
    `PAYMENT : <code>AUTO PAID</code>`,
    '',
  ];

  const plainEntries = Object.entries(order.customerInputsPlain ?? {});
  let hasRegionField = false;
  for (const [key, value] of plainEntries) {
    const label = formatInputFieldLabel(key);
    if (label === 'REGION') hasRegionField = true;
    lines.push(`${escapeHtml(label)} : <code>${escapeHtml(value)}</code>`);
  }

  const pkgLabel = order.quantity > 1 ? `${ctx.packageName} x${order.quantity}` : ctx.packageName;
  lines.push(`PACKAGES : <code>${escapeHtml(pkgLabel)}</code>`);

  if (!hasRegionField && ctx.regionLabel) {
    lines.push(`REGION : <code>${escapeHtml(ctx.regionLabel)}</code>`);
  }

  const replies = (ctx.customerReplies ?? []).filter((r) => r.trim().length > 0);
  if (replies.length === 1) {
    lines.push(`CUSTOMER REPLY : <code>${escapeHtml(replies[0]!)}</code>`);
  } else if (replies.length > 1) {
    replies.forEach((reply, idx) => {
      lines.push(`CUSTOMER REPLY #${idx + 1} : <code>${escapeHtml(reply)}</code>`);
    });
  }

  lines.push('', `<b>Game: ${escapeHtml(ctx.gameLabel)}</b>`, DIVIDER);

  if (note) {
    lines.push(escapeHtml(note));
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
): InlineKeyboard {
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
