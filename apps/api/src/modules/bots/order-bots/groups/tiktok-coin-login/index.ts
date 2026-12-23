import { InlineKeyboard } from 'grammy';
import { escapeHtml } from '../../../../notifications/telegram-html.util';
import type { OrderDocument } from '../../../../orders/schemas/order.schema';
import {
  GroupActiveKeyboardOptions,
  GroupCardRenderContext,
  GroupCustomerClaimNoticeParams,
  GroupFailureAction,
  GroupRoutingRule,
  resolveOrderProcessedBy,
  resolveOrderStatusText,
} from '../group-profile.types';

const DIVIDER = '━━━━━━━━━━━━━━';

function formatTikTokCredentialLabel(key: string): string {
  const normalized = key.trim().toLowerCase();
  if (normalized === 'tiktok_login' || normalized === 'login_email' || normalized === 'email') {
    return 'Username / Mail / Number';
  }
  if (
    normalized === 'tiktok_password' ||
    normalized === 'login_password' ||
    normalized === 'password'
  ) {
    return 'Password';
  }
  return key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export const tiktokCoinLoginGroup: GroupRoutingRule = {
  folderKey: 'tiktok-coin-login',
  displayName: 'TikTok Coin Login',
  targetKind: 'category',
  targetSlug: 'login-tiktok-coins',
  flow: 'LOGIN_CONTACT',
  cardHeader: 'TIKTOK COIN LOGIN TOP-UP',
  gameFooter: 'TIKTOK COINS',
  aliases: [
    'tiktok coin login',
    'tiktok coins login',
    'tiktok coins',
    'tiktok coin',
    'tiktok login',
  ],
  supportsQrLogin: false,
  supportsCredentialsDm: true,
  supportsOtpRequest: false,

  renderCard(order: OrderDocument, ctx: GroupCardRenderContext, note?: string): string {
    const pkgLabel = order.quantity > 1 ? `${ctx.packageName} x${order.quantity}` : ctx.packageName;
    const lines: string[] = [
      '<b>TIKTOK COIN LOGIN TOP-UP</b>',
      DIVIDER,
      `Order ID : <code>${escapeHtml(order.orderCode)}</code>`,
      `Order From : <code>${escapeHtml(ctx.customerLabel)}</code>`,
      `Processed By : <code>${escapeHtml(resolveOrderProcessedBy(order))}</code>`,
      '',
      `Package : <code>${escapeHtml(pkgLabel)}</code>`,
      'TikTok Login : <code>Sent privately to claiming operator DM</code>',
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
      kb.url('Open Bot DM for TikTok Login', opts.credentialDeepLink).row();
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
    if (action === 'wrong_input') return 'Wrong TikTok Username / Mail / Number or Password';
    return 'TikTok coin login top-up processing error';
  },

  renderCredentialsDm(orderCode: string, values: Record<string, string>): string {
    const visible = Object.entries(values).filter(([key]) => !key.startsWith('customer_reply_'));
    return [
      `<b>TikTok Login Credentials — ${escapeHtml(orderCode)}</b>`,
      ...visible.map(
        ([key, val]) =>
          `${escapeHtml(formatTikTokCredentialLabel(key))} : <code>${escapeHtml(val)}</code>`,
      ),
    ].join('\n');
  },

  buildCustomerClaimNotice(params: GroupCustomerClaimNoticeParams): string | null {
    const rawUsername = params.tiktokContactUsername?.trim() || '';
    if (!rawUsername) return null;
    const contact = rawUsername.startsWith('@') ? rawUsername : `@${rawUsername}`;
    return [
      '<b>TikTok Coin Login — Operator Contact</b>',
      DIVIDER,
      `<b>Order:</b> <code>${escapeHtml(params.orderCode)}</code>`,
      `<b>Package:</b> ${escapeHtml(params.packageName)}`,
      '',
      `Please message ${escapeHtml(contact)} on Telegram to verify login and complete your TikTok Coins order.`,
    ].join('\n');
  },
};
