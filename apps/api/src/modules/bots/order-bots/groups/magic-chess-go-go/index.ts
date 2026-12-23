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

export const magicChessGoGoGroup: GroupRoutingRule = {
  folderKey: 'magic-chess-go-go',
  displayName: 'Magic Chess: Go Go',
  targetKind: 'category',
  targetSlug: 'magic-chess-go-go',
  flow: 'DIRECT_UID',
  cardHeader: 'MAGIC CHESS: GO GO',
  gameFooter: 'MAGIC CHESS: GO GO',
  aliases: [
    'magic chess go go',
    'magin chess go go',
    'magic chess',
    'magin chess',
    'magic chess gogo',
  ],
  supportsQrLogin: false,
  supportsCredentialsDm: false,
  supportsOtpRequest: false,

  renderCard(order: OrderDocument, ctx: GroupCardRenderContext, note?: string): string {
    const pkgLabel = order.quantity > 1 ? `${ctx.packageName} x${order.quantity}` : ctx.packageName;
    const plain = order.customerInputsPlain ?? {};
    const userId = plain.user_id ?? plain.uid ?? plain.player_id ?? '';
    const zoneId = plain.zone_id ?? plain.server_id ?? '';

    const lines: string[] = [
      '<b>MAGIC CHESS: GO GO</b>',
      DIVIDER,
      `Order ID : <code>${escapeHtml(order.orderCode)}</code>`,
      `Order From : <code>${escapeHtml(ctx.customerLabel)}</code>`,
      `Processed By : <code>${escapeHtml(resolveOrderProcessedBy(order))}</code>`,
      '',
    ];
    if (userId) {
      lines.push(`User ID : <code>${escapeHtml(userId)}</code>`);
    }
    if (zoneId) {
      lines.push(`Zone ID : <code>${escapeHtml(zoneId)}</code>`);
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
      .text('WRONG UID / ZONE', `mord:fail_wrong_uid:${order.id}`)
      .row()
      .text('ERROR', `mord:fail_error:${order.id}`)
      .text('OTHER REASON', `mord:fail_other:${order.id}`)
      .row()
      .text('Release', `mord:release:${order.id}`)
      .text('Reassign (Manager)', `mord:reassign_menu:${order.id}`);
  },

  resolveFailureReason(action: GroupFailureAction): string {
    if (action === 'wrong_input') return 'Wrong Magic Chess User ID or Zone ID';
    return 'Magic Chess: Go Go processing error';
  },
};
