import { CustomerInfoPromptType, StaffRole } from '@dsdukan/shared';
import type { GroupRoutingRule } from '../../bots/order-bots/groups';
import type { OrderDocument } from '../../orders/schemas/order.schema';
import type { PublicStaff } from '../../staff/staff.service';

export const WHITELISTED_ROLES = new Set([
  StaffRole.OPERATOR,
  StaffRole.MANAGER,
  StaffRole.SUPER_ADMIN,
]);

export const MANAGER_ROLES = new Set([StaffRole.MANAGER, StaffRole.SUPER_ADMIN]);

export interface ManualActionResult {
  ok: boolean;
  alert?: string;
  deepLink?: string;
}

export interface AuthorizedClaimerResult extends ManualActionResult {
  order?: OrderDocument;
  staff?: PublicStaff;
}

export interface OrderCardContext {
  groupName: string;
  productName: string;
  productSlug: string;
  packageName: string;
  gameLabel: string;
  customerLabel: string;
  isQrLogin: boolean;
  regionLabel: string | null;
  customerReplies?: string[];
  groupProfile?: GroupRoutingRule | null;
}

export interface PendingStaffPrompt {
  orderId: string;
  promptMessageId: number | null;
  promptChatId?: string | number | null;
}

export function customPromptRedisKey(botId: string, staffTgId: string): string {
  return `order-bot:custom-prompt:${botId}:${staffTgId}`;
}

export function failReasonRedisKey(botId: string, staffTgId: string): string {
  return `order-bot:fail-reason:${botId}:${staffTgId}`;
}

export function qrUploadRedisKey(botId: string, staffTgId: string): string {
  return `order-bot:qr-upload:${botId}:${staffTgId}`;
}

export function parsePendingPrompt(raw: string | null): PendingStaffPrompt | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      orderId?: unknown;
      promptMessageId?: unknown;
      promptChatId?: unknown;
    };
    if (typeof parsed.orderId === 'string' && parsed.orderId.trim()) {
      return {
        orderId: parsed.orderId.trim(),
        promptMessageId:
          typeof parsed.promptMessageId === 'number' ? parsed.promptMessageId : null,
        promptChatId:
          typeof parsed.promptChatId === 'number' || typeof parsed.promptChatId === 'string'
            ? parsed.promptChatId
            : null,
      };
    }
  } catch {
    return { orderId: raw.trim(), promptMessageId: null, promptChatId: null };
  }
  return null;
}

export function defaultPromptFor(type: CustomerInfoPromptType): string {
  switch (type) {
    case CustomerInfoPromptType.OTP:
      return 'Please send the one-time password to continue your order.';
    case CustomerInfoPromptType.CREDENTIALS:
      return 'Please send the requested account credentials.';
    default:
      return 'Please send the requested information.';
  }
}
