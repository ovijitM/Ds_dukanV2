import { OrderStatus } from '@dsdukan/shared';
import type { InlineKeyboard } from 'grammy';
import type { OrderDocument } from '../../../orders/schemas/order.schema';

export type GroupFulfillmentFlow =
  | 'DIRECT_UID'
  | 'QR_LOGIN'
  | 'LOGIN_CREDENTIALS'
  | 'LOGIN_OTP'
  | 'LOGIN_CONTACT';

export type GroupFailureAction = 'wrong_input' | 'error' | 'price_higher' | 'scan_failed';

export interface GroupCardRenderContext {
  groupName: string;
  productName: string;
  productSlug: string;
  packageName: string;
  gameLabel: string;
  customerLabel: string;
  regionLabel: string | null;
  customerReplies?: string[];
}

export interface GroupActiveKeyboardOptions {
  credentialDeepLink?: string;
}

export interface GroupCustomerClaimNoticeParams {
  orderCode: string;
  productName: string;
  packageName: string;
  operatorLabel: string;
  tiktokContactUsername?: string | null;
}

export interface GroupRoutingRule {
  /** Folder & canonical identifier for this manual group bot. */
  folderKey: string;
  /** Default group display name shown in Admin and Telegram binding confirmations. */
  displayName: string;
  /** Whether this group routes a specific product variant or an entire category. */
  targetKind: 'product' | 'category';
  /** Seeded product or category slug in MongoDB catalog. */
  targetSlug: string;
  /** Individual fulfillment workflow mode for this group bot. */
  flow: GroupFulfillmentFlow;
  /** Optional custom card header override displayed at the top of the Telegram order card. */
  cardHeader?: string;
  /** Optional custom game footer override displayed at the bottom of the Telegram order card. */
  gameFooter?: string;
  /** Normalized Telegram group titles that auto-bind to this group bot. */
  aliases: readonly string[];

  /** Explicit per-group capability flags. */
  supportsQrLogin: boolean;
  supportsCredentialsDm: boolean;
  supportsOtpRequest: boolean;
  /** When true, group cards are sent as plain text with NO inline buttons; staff replies "done" or "can't". */
  replyOnlyActions?: boolean;
  otpInitialPrompt?: string;
  otpResendPrompt?: string;

  /** Renders this group's individual order card HTML. */
  renderCard(order: OrderDocument, ctx: GroupCardRenderContext, note?: string): string;
  /** Builds this group's individual active-order inline keyboard after staff claims. */
  buildActiveKeyboard(order: OrderDocument, opts?: GroupActiveKeyboardOptions): InlineKeyboard;
  /** Returns this group's tailored failure reason for refund buttons. */
  resolveFailureReason(action: GroupFailureAction): string;
  /** Formats private login credentials sent to the claiming operator's DM. */
  renderCredentialsDm?(orderCode: string, values: Record<string, string>): string;
  /** Optional customer message sent automatically when staff claims this group's order. */
  buildCustomerClaimNotice?(params: GroupCustomerClaimNoticeParams): string | null;
}

export function normalizeGroupTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function resolveOrderProcessedBy(order: OrderDocument): string {
  const isTerminal =
    order.status === OrderStatus.COMPLETED ||
    order.status === OrderStatus.REFUNDED ||
    order.status === OrderStatus.PARTIALLY_REFUNDED ||
    order.status === OrderStatus.REJECTED_NO_REFUND;

  if (order.claimedByActorLabel) return order.claimedByActorLabel;
  if (order.claimedByOperatorTelegramId) return order.claimedByOperatorTelegramId;
  return isTerminal ? 'Admin' : 'Waiting to claim';
}

export function resolveOrderStatusText(order: OrderDocument): string {
  if (order.status === OrderStatus.QUEUED_MANUAL) return 'Order Queued';
  if (order.status === OrderStatus.COMPLETED) return 'Order Completed';
  if (order.status === OrderStatus.REJECTED_NO_REFUND) return 'Order Rejected';
  if (order.status === OrderStatus.PARTIALLY_REFUNDED) return 'Order Partially Refunded';
  if (order.status === OrderStatus.REFUNDED) return 'Order Refunded';
  if (order.status === OrderStatus.FAILED_PENDING_REFUND) return 'Failed — Pending Refund Review';
  if (order.qrStatus === 'QR_SENT') return 'QR Sent — Waiting for Scan';
  if (order.qrStatus === 'SCAN_DONE') return 'QR Scanned — Complete Top-Up';
  if (order.qrStatus === 'QR_EXPIRED') return 'QR Expired — Send New QR';
  if (order.awaitingCustomerInfo) return 'Waiting for Customer OTP / Reply';
  return 'Order Processing';
}
