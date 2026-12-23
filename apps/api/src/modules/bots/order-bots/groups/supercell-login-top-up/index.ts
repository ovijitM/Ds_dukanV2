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

function formatSupercellCredentialLabel(key: string): string {
  const normalized = key.trim().toLowerCase();
  if (normalized === 'supercell_email' || normalized === 'email') {
    return 'Supercell Mail';
  }
  if (normalized === 'supercell_otp' || normalized === 'otp') {
    return 'OTP Code';
  }
  return key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export const supercellLoginTopUpGroup: GroupRoutingRule = {
  folderKey: 'supercell-login-top-up',
  displayName: 'Supercell Login Top-Up',
  targetKind: 'category',
  targetSlug: 'supercell-login-top-up',
  flow: 'LOGIN_OTP',
  cardHeader: 'SUPERCELL LOGIN TOP-UP',
  gameFooter: 'SUPERCELL LOGIN',
  aliases: ['supercell login top up', 'supercell login topup', 'supercell login', 'supercell'],
  supportsQrLogin: false,
  supportsCredentialsDm: true,
  supportsOtpRequest: true,
  otpInitialPrompt:
    'Please send your Supercell ID verification OTP code so our operator can log in and complete your order.',
  otpResendPrompt:
    'Your Supercell OTP code expired. Please send a new 6-digit Supercell ID verification code now.',

  renderCard(order: OrderDocument, ctx: GroupCardRenderContext, note?: string): string {
    const pkgLabel = order.quantity > 1 ? `${ctx.packageName} x${order.quantity}` : ctx.packageName;
    const lines: string[] = [
      '<b>SUPERCELL LOGIN TOP-UP</b>',
      DIVIDER,
      `Order ID : <code>${escapeHtml(order.orderCode)}</code>`,
      `Order From : <code>${escapeHtml(ctx.customerLabel)}</code>`,
      `Processed By : <code>${escapeHtml(resolveOrderProcessedBy(order))}</code>`,
      '',
      `Game : <code>${escapeHtml(ctx.productName)}</code>`,
      `Package : <code>${escapeHtml(pkgLabel)}</code>`,
      'Supercell Mail + OTP : <code>Sent privately to claiming operator DM</code>',
    ];

    const replies = (ctx.customerReplies ?? []).filter((r) => r.trim().length > 0);
    if (replies.length === 1) {
      lines.push(`New OTP Reply : <code>${escapeHtml(replies[0]!)}</code>`);
    } else if (replies.length > 1) {
      replies.forEach((reply, idx) => {
        lines.push(`New OTP Reply #${idx + 1} : <code>${escapeHtml(reply)}</code>`);
      });
    }

    lines.push('', `<b>Status:</b> ${escapeHtml(resolveOrderStatusText(order))}`);
    const trimmedNote = note?.trim();
    if (trimmedNote && trimmedNote !== 'Waiting for customer reply.') {
      lines.push(`<i>${escapeHtml(trimmedNote)}</i>`);
    }
    return lines.join('\n');
  },

  buildActiveKeyboard(order: OrderDocument, opts?: GroupActiveKeyboardOptions): InlineKeyboard {
    const kb = new InlineKeyboard();
    if (opts?.credentialDeepLink) {
      kb.url('Open Bot DM for Mail + OTP', opts.credentialDeepLink).row();
    }
    kb.text('Request New OTP', `mord:otp_resend:${order.id}`).row();
    return kb
      .text('COMPLETED', `mord:done:${order.id}`)
      .text('WRONG EMAIL / OTP', `mord:fail_wrong_uid:${order.id}`)
      .row()
      .text('PRICE HIGHER', `mord:fail_price:${order.id}`)
      .text('ERROR', `mord:fail_error:${order.id}`)
      .row()
      .text('OTHER REASON', `mord:fail_other:${order.id}`)
      .text('Release', `mord:release:${order.id}`)
      .row()
      .text('Reassign (Manager)', `mord:reassign_menu:${order.id}`);
  },

  resolveFailureReason(action: GroupFailureAction): string {
    if (action === 'wrong_input') return 'Wrong Supercell Email or OTP Code';
    if (action === 'price_higher') return 'Account store price is higher than expected';
    return 'Supercell login top-up processing error';
  },

  renderCredentialsDm(orderCode: string, values: Record<string, string>): string {
    const visible = Object.entries(values).filter(([key]) => !key.startsWith('customer_reply_'));
    return [
      `<b>Supercell Login Info — ${escapeHtml(orderCode)}</b>`,
      ...visible.map(
        ([key, val]) =>
          `${escapeHtml(formatSupercellCredentialLabel(key))} : <code>${escapeHtml(val)}</code>`,
      ),
    ].join('\n');
  },
};
