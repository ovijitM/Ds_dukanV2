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

export const mobileLegendsGroup: GroupRoutingRule = {
  folderKey: 'mobile-legends',
  displayName: 'Mobile Legends',
  targetKind: 'category',
  targetSlug: 'mobile-legends',
  flow: 'DIRECT_UID',
  cardHeader: 'MOBILE LEGENDS BANG BANG',
  gameFooter: 'MOBILE LEGENDS BANG BANG',
  aliases: ['mobile legends', 'mobile legends bang bang', 'mlbb'],
  supportsQrLogin: false,
  supportsCredentialsDm: false,
  supportsOtpRequest: false,

  renderCard(order: OrderDocument, ctx: GroupCardRenderContext, note?: string): string {
    const pkgLabel = order.quantity > 1 ? `${ctx.packageName} x${order.quantity}` : ctx.packageName;
    const plain = order.customerInputsPlain ?? {};
    const uid = plain.user_id ?? plain.uid ?? plain.player_id ?? '';
    const serverId = plain.zone_id ?? plain.server_id ?? plain.server ?? '';

    const lines: string[] = [
      '<b>MOBILE LEGENDS BANG BANG</b>',
      DIVIDER,
      `Order ID : <code>${escapeHtml(order.orderCode)}</code>`,
      `Order From : <code>${escapeHtml(ctx.customerLabel)}</code>`,
      `Processed By : <code>${escapeHtml(resolveOrderProcessedBy(order))}</code>`,
      '',
    ];
    if (uid) {
      lines.push(`Game UID/ID : <code>${escapeHtml(uid)}</code>`);
    }
    if (serverId) {
      lines.push(`Game Server ID : <code>${escapeHtml(serverId)}</code>`);
    }
    lines.push(`Package : <code>${escapeHtml(pkgLabel)}</code>`);
    if (ctx.regionLabel) {
      lines.push(`Region : <code>${escapeHtml(ctx.regionLabel)}</code>`);
    }
    lines.push('', `<b>Status:</b> ${escapeHtml(resolveOrderStatusText(order))}`);
    const trimmedNote = note?.trim();
    if (trimmedNote) {
      lines.push(`<i>${escapeHtml(trimmedNote)}</i>`);
    }
    return lines.join('\n');
  },

  buildActiveKeyboard(order: OrderDocument, _opts?: GroupActiveKeyboardOptions): InlineKeyboard {
    return new InlineKeyboard()
      .text('COMPLETED', `mord:done:${order.id}`)
      .text('WRONG UID / SERVER', `mord:fail_wrong_uid:${order.id}`)
      .row()
      .text('ERROR', `mord:fail_error:${order.id}`)
      .text('OTHER REASON', `mord:fail_other:${order.id}`)
      .row()
      .text('Release', `mord:release:${order.id}`)
      .text('Reassign (Manager)', `mord:reassign_menu:${order.id}`);
  },

  resolveFailureReason(action: GroupFailureAction): string {
    if (action === 'wrong_input') return 'Wrong Mobile Legends UID or Server ID';
    return 'Mobile Legends top-up processing error';
  },
};
