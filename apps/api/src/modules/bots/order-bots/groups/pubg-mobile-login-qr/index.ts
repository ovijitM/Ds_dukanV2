import { InlineKeyboard } from 'grammy';
import { escapeHtml } from '../../../../notifications/telegram-html.util';
import type { OrderDocument } from '../../../../orders/schemas/order.schema';
import {
  GroupActiveKeyboardOptions,
  GroupCardRenderContext,
  GroupFailureAction,
  GroupRoutingRule,
  resolveOrderProcessedBy,
  resolveOrderStatusText,
} from '../group-profile.types';

const DIVIDER = '━━━━━━━━━━━━━━';

export const pubgMobileLoginQrGroup: GroupRoutingRule = {
  folderKey: 'pubg-mobile-login-qr',
  displayName: 'PUBG Mobile Login QR',
  targetKind: 'category',
  targetSlug: 'login-pubg-mobile',
  flow: 'QR_LOGIN',
  cardHeader: 'PUBG MOBILE LOGIN QR',
  gameFooter: 'PUBG MOBILE',
  aliases: ['pubg mobile login qr', 'pubg mobile login', 'pubg login qr', 'pubg login'],
  supportsQrLogin: true,
  supportsCredentialsDm: false,
  supportsOtpRequest: false,

  renderCard(order: OrderDocument, ctx: GroupCardRenderContext, note?: string): string {
    const pkgLabel = order.quantity > 1 ? `${ctx.packageName} x${order.quantity}` : ctx.packageName;
    const plain = order.customerInputsPlain ?? {};
    const gameNameOrUid =
      plain.game_name_or_uid ?? plain.player_id ?? plain.uid ?? Object.values(plain)[0] ?? '';

    const lines: string[] = [
      '<b>PUBG MOBILE LOGIN QR</b>',
      DIVIDER,
      `Order ID : <code>${escapeHtml(order.orderCode)}</code>`,
      `Order From : <code>${escapeHtml(ctx.customerLabel)}</code>`,
      `Processed By : <code>${escapeHtml(resolveOrderProcessedBy(order))}</code>`,
      '',
    ];

    if (gameNameOrUid) {
      lines.push(`Game Name / UID : <code>${escapeHtml(gameNameOrUid)}</code>`);
    }
    lines.push(
      `Method : <code>${escapeHtml(ctx.productName)}</code>`,
      `Package : <code>${escapeHtml(pkgLabel)}</code>`,
      '',
      `<b>Status:</b> ${escapeHtml(resolveOrderStatusText(order))}`,
    );

    const trimmedNote = note?.trim();
    if (trimmedNote) {
      lines.push(`<i>${escapeHtml(trimmedNote)}</i>`);
    }
    return lines.join('\n');
  },

  buildActiveKeyboard(order: OrderDocument, _opts?: GroupActiveKeyboardOptions): InlineKeyboard {
    const kb = new InlineKeyboard();
    const qrBtnLabel =
      order.qrStatus === 'QR_SENT' ||
      order.qrStatus === 'QR_EXPIRED' ||
      order.qrStatus === 'SCAN_DONE'
        ? 'Send New QR'
        : 'Send QR Code';
    kb.text(qrBtnLabel, `mord:qr_send:${order.id}`).row();

    return kb
      .text('COMPLETED', `mord:done:${order.id}`)
      .text('SCAN FAILED', `mord:fail_scan:${order.id}`)
      .row()
      .text('WRONG UID', `mord:fail_wrong_uid:${order.id}`)
      .text('ERROR', `mord:fail_error:${order.id}`)
      .row()
      .text('OTHER REASON', `mord:fail_other:${order.id}`)
      .text('Release', `mord:release:${order.id}`)
      .row()
      .text('Reassign (Manager)', `mord:reassign_menu:${order.id}`);
  },

  resolveFailureReason(action: GroupFailureAction): string {
    if (action === 'scan_failed') return 'QR scan failed or customer did not respond';
    if (action === 'wrong_input') return 'Wrong PUBG Game Name / UID';
    return 'PUBG QR login processing error';
  },
};
