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

export const pubgCnWebGroup: GroupRoutingRule = {
  folderKey: 'pubg-cn-web',
  displayName: 'PUBG CN Web / Razer',
  targetKind: 'product',
  targetSlug: 'pubg-cn-web',
  flow: 'DIRECT_UID',
  cardHeader: 'PUBG MOBILE CN WEB/RAZER ORDER',
  gameFooter: 'PUBG MOBILE',
  aliases: ['pubg cn web razer', 'pubg cn web', 'pubg cn', 'pubg razer'],
  supportsQrLogin: false,
  supportsCredentialsDm: false,
  supportsOtpRequest: false,
  replyOnlyActions: true,

  renderCard(order: OrderDocument, ctx: GroupCardRenderContext, note?: string): string {
    const pkgLabel = order.quantity > 1 ? `${ctx.packageName} x${order.quantity}` : ctx.packageName;
    const plain = order.customerInputsPlain ?? {};
    const uid = plain.player_id ?? plain.uid ?? Object.values(plain)[0] ?? '';

    const lines: string[] = [
      '<b>PUBG MOBILE CN WEB/RAZER ORDER</b>',
      DIVIDER,
      `Order ID : <code>${escapeHtml(order.orderCode)}</code>`,
      `Order From : <code>${escapeHtml(ctx.customerLabel)}</code>`,
      `Processed By : <code>${escapeHtml(resolveOrderProcessedBy(order))}</code>`,
      '',
    ];
    if (uid) {
      lines.push(`Game UID/ID : <code>${escapeHtml(uid)}</code>`);
    }
    lines.push(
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

  buildActiveKeyboard(_order: OrderDocument, _opts?: GroupActiveKeyboardOptions): InlineKeyboard {
    return new InlineKeyboard();
  },

  resolveFailureReason(action: GroupFailureAction): string {
    if (action === 'wrong_input') return 'Wrong PUBG Game UID / ID';
    return 'PUBG CN Web / Razer processing error';
  },
};
