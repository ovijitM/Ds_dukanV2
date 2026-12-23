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

export const telegramItemsGroup: GroupRoutingRule = {
  folderKey: 'telegram-items',
  displayName: 'Telegram Items',
  targetKind: 'category',
  targetSlug: 'telegram-items',
  flow: 'DIRECT_UID',
  cardHeader: 'TELEGRAM ITEMS',
  gameFooter: 'TELEGRAM ITEMS',
  aliases: ['telegram items', 'telegram iteams', 'teligram iteams', 'teligram items'],
  supportsQrLogin: false,
  supportsCredentialsDm: false,
  supportsOtpRequest: false,

  renderCard(order: OrderDocument, ctx: GroupCardRenderContext, note?: string): string {
    const pkgLabel = order.quantity > 1 ? `${ctx.packageName} x${order.quantity}` : ctx.packageName;
    const plain = order.customerInputsPlain ?? {};
    const rawUsername = plain.telegram_username ?? plain.username ?? Object.values(plain)[0] ?? '';
    const displayUsername = rawUsername
      ? rawUsername.startsWith('@')
        ? rawUsername
        : `@${rawUsername}`
      : '';

    const lines: string[] = [
      '<b>TELEGRAM ITEMS</b>',
      DIVIDER,
      `Order ID : <code>${escapeHtml(order.orderCode)}</code>`,
      `Order From : <code>${escapeHtml(ctx.customerLabel)}</code>`,
      `Processed By : <code>${escapeHtml(resolveOrderProcessedBy(order))}</code>`,
      '',
    ];
    if (displayUsername) {
      lines.push(`Telegram Username : <code>${escapeHtml(displayUsername)}</code>`);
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
      .text('WRONG USERNAME', `mord:fail_wrong_uid:${order.id}`)
      .row()
      .text('ERROR', `mord:fail_error:${order.id}`)
      .text('OTHER REASON', `mord:fail_other:${order.id}`)
      .row()
      .text('Release', `mord:release:${order.id}`)
      .text('Reassign (Manager)', `mord:reassign_menu:${order.id}`);
  },

  resolveFailureReason(action: GroupFailureAction): string {
    if (action === 'wrong_input') return 'Wrong Telegram Username';
    return 'Telegram Items delivery error';
  },
};
