import { OrderBotStatus } from '@dsdukan/shared';

export interface OrderBotSafeView {
  id: string;
  name: string;
  botTelegramId: string;
  botUsername: string;
  status: OrderBotStatus;
  isWebhookEnabled: boolean;
  lastError: string | null;
  lastHealthCheckAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FulfillmentGroupView {
  id: string;
  name: string;
  orderBotId: string;
  orderBotName: string | null;
  telegramChatId: string;
  messageThreadId: number | null;
  assignedCategoryIds: string[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GroupSlaStats {
  avgClaimMs: number | null;
  avgCompleteMs: number | null;
  openCount: number;
}

export interface CategoryOption {
  id: string;
  name: string;
  fallbackEmoji: string;
}
