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

export const genshinImpactGroup: GroupRoutingRule = {
  folderKey: 'genshin-impact',
  displayName: 'Genshin Impact',
  targetKind: 'category',
  targetSlug: 'genshin-impact',
  flow: 'DIRECT_UID',
  cardHeader: 'GENSHIN IMPACT TOP-UP',
  gameFooter: 'GENSHIN IMPACT',
  aliases: ['genshin impact', 'genshin'],
  supportsQrLogin: false,
  supportsCredentialsDm: false,
  supportsOtpRequest: false,

  renderCard(order: OrderDocument, ctx: GroupCardRenderContext, note?: string): string {
    const pkgLabel = order.quantity > 1 ? `${ctx.packageName} x${order.quantity}` : ctx.packageName;
    const plain = order.customerInputsPlain ?? {};
    const uid = plain.uid ?? plain.player_id ?? '';
    const server = plain.server ?? plain.region ?? plain.server_id ?? '';

    const lines: string[] = [
      '<b>GENSHIN IMPACT TOP-UP</b>',
      DIVIDER,
      `Order ID : <code>${escapeHtml(order.orderCode)}</code>`,
      `Order From : <code>${escapeHtml(ctx.customerLabel)}</code>`,
      `Processed By : <code>${escapeHtml(resolveOrderProcessedBy(order))}</code>`,
      '',
    ];
    if (uid) {
      lines.push(`Game UID/ID : <code>${escapeHtml(uid)}</code>`);
    }
    if (server) {
      lines.push(`Game Server / Region : <code>${escapeHtml(server)}</code>`);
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
    if (action === 'wrong_input') return 'Wrong Genshin UID or Server / Region Name';
    return 'Genshin Impact top-up processing error';
  },
};
