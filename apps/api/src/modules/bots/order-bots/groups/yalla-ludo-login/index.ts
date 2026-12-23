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

function formatYallaLudoCredentialLabel(key: string): string {
  const normalized = key.trim().toLowerCase();
  if (normalized === 'game_email' || normalized === 'email' || normalized === 'login_email') {
    return 'Game Mail';
  }
  if (
    normalized === 'game_password' ||
    normalized === 'password' ||
    normalized === 'login_password'
  ) {
    return 'Password';
  }
  return key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export const yallaLudoLoginGroup: GroupRoutingRule = {
  folderKey: 'yalla-ludo-login',
  displayName: 'Yalla Ludo Login',
  targetKind: 'category',
  targetSlug: 'login-yalla-ludo',
  flow: 'LOGIN_CREDENTIALS',
  cardHeader: 'YALLA LUDO LOGIN TOP-UP',
  gameFooter: 'YALLA LUDO',
  aliases: ['yalla ludo login', 'yalla ludu login', 'yalla ludo', 'yalla ludu'],
  supportsQrLogin: false,
  supportsCredentialsDm: true,
  supportsOtpRequest: false,

  renderCard(order: OrderDocument, ctx: GroupCardRenderContext, note?: string): string {
    const pkgLabel = order.quantity > 1 ? `${ctx.packageName} x${order.quantity}` : ctx.packageName;
    const lines: string[] = [
      '<b>YALLA LUDO LOGIN TOP-UP</b>',
      DIVIDER,
      `Order ID : <code>${escapeHtml(order.orderCode)}</code>`,
      `Order From : <code>${escapeHtml(ctx.customerLabel)}</code>`,
      `Processed By : <code>${escapeHtml(resolveOrderProcessedBy(order))}</code>`,
      '',
      `Variant : <code>${escapeHtml(ctx.productName)}</code>`,
      `Package : <code>${escapeHtml(pkgLabel)}</code>`,
      'Game Login : <code>Sent privately to claiming operator DM</code>',
      '',
      `<b>Status:</b> ${escapeHtml(resolveOrderStatusText(order))}`,
    ];
    const trimmedNote = note?.trim();
    if (trimmedNote) {
      lines.push(`<i>${escapeHtml(trimmedNote)}</i>`);
    }
    return lines.join('\n');
  },

  buildActiveKeyboard(order: OrderDocument, opts?: GroupActiveKeyboardOptions): InlineKeyboard {
    const kb = new InlineKeyboard();
    if (opts?.credentialDeepLink) {
      kb.url('Open Bot DM for Game Login', opts.credentialDeepLink).row();
    }
    return kb
      .text('COMPLETED', `mord:done:${order.id}`)
      .text('WRONG LOGIN / PASSWORD', `mord:fail_wrong_uid:${order.id}`)
      .row()
      .text('ERROR', `mord:fail_error:${order.id}`)
      .text('OTHER REASON', `mord:fail_other:${order.id}`)
      .row()
      .text('Release', `mord:release:${order.id}`)
      .text('Reassign (Manager)', `mord:reassign_menu:${order.id}`);
  },

  resolveFailureReason(action: GroupFailureAction): string {
    if (action === 'wrong_input') return 'Wrong Yalla Ludo Game Mail or Password';
    return 'Yalla Ludo login top-up processing error';
  },

  renderCredentialsDm(orderCode: string, values: Record<string, string>): string {
    const visible = Object.entries(values).filter(([key]) => !key.startsWith('customer_reply_'));
    return [
      `<b>Yalla Ludo Login Credentials — ${escapeHtml(orderCode)}</b>`,
      ...visible.map(
        ([key, val]) =>
          `${escapeHtml(formatYallaLudoCredentialLabel(key))} : <code>${escapeHtml(val)}</code>`,
      ),
    ].join('\n');
  },
};
