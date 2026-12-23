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

function formatEfootballCredentialLabel(key: string): string {
  const normalized = key.trim().toLowerCase();
  if (normalized === 'konami_mail' || normalized === 'login_email' || normalized === 'email') {
    return 'Konami Mail';
  }
  if (
    normalized === 'konami_password' ||
    normalized === 'login_password' ||
    normalized === 'password'
  ) {
    return 'Password';
  }
  return key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export const efootballTopUpGroup: GroupRoutingRule = {
  folderKey: 'efootball-top-up',
  displayName: 'eFootball Top-Up',
  targetKind: 'category',
  targetSlug: 'login-efootball',
  flow: 'LOGIN_OTP',
  cardHeader: 'EFOOTBALL LOGIN TOP-UP',
  gameFooter: 'EFOOTBALL',
  aliases: ['efootball top up', 'efootball topup', 'efootball login', 'efootball'],
  supportsQrLogin: false,
  supportsCredentialsDm: true,
  supportsOtpRequest: true,
  otpInitialPrompt:
    'Please send the Konami login OTP code sent to your email so our operator can complete your eFootball top-up.',
  otpResendPrompt:
    'Your previous Konami OTP code expired. Please send a fresh OTP code now to continue your eFootball top-up.',

  renderCard(order: OrderDocument, ctx: GroupCardRenderContext, note?: string): string {
    const pkgLabel = order.quantity > 1 ? `${ctx.packageName} x${order.quantity}` : ctx.packageName;
    const lines: string[] = [
      '<b>EFOOTBALL LOGIN TOP-UP</b>',
      DIVIDER,
      `Order ID : <code>${escapeHtml(order.orderCode)}</code>`,
      `Order From : <code>${escapeHtml(ctx.customerLabel)}</code>`,
      `Processed By : <code>${escapeHtml(resolveOrderProcessedBy(order))}</code>`,
      '',
      `Platform : <code>${escapeHtml(ctx.productName)}</code>`,
      `Package : <code>${escapeHtml(pkgLabel)}</code>`,
      'Konami Login : <code>Sent privately to claiming operator DM</code>',
    ];

    const replies = (ctx.customerReplies ?? []).filter((r) => r.trim().length > 0);
    if (replies.length === 1) {
      lines.push(`Customer OTP : <code>${escapeHtml(replies[0]!)}</code>`);
    } else if (replies.length > 1) {
      replies.forEach((reply, idx) => {
        lines.push(`Customer OTP #${idx + 1} : <code>${escapeHtml(reply)}</code>`);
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
      kb.url('Open Bot DM for Konami Login', opts.credentialDeepLink).row();
    }
    if (order.awaitingCustomerInfo || order.customerInfoPromptType) {
      kb.text('OTP Expired / Resend OTP', `mord:otp_resend:${order.id}`).row();
    } else {
      kb.text('Request Konami OTP', `mord:otp_direct:${order.id}`).row();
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
    if (action === 'wrong_input') return 'Wrong Konami Mail, Password, or OTP';
    return 'eFootball login top-up processing error';
  },

  renderCredentialsDm(orderCode: string, values: Record<string, string>): string {
    const visible = Object.entries(values).filter(([key]) => !key.startsWith('customer_reply_'));
    return [
      `<b>eFootball Konami Credentials — ${escapeHtml(orderCode)}</b>`,
      ...visible.map(
        ([key, val]) =>
          `${escapeHtml(formatEfootballCredentialLabel(key))} : <code>${escapeHtml(val)}</code>`,
      ),
    ].join('\n');
  },
};
