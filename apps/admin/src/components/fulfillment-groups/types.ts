import { FulfillmentMode, OrderBotStatus } from '@dsdukan/shared';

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
  presetKey?: string | null;
  orderBotId: string | null;
  orderBotName: string | null;
  telegramChatId: string;
  isTelegramBound?: boolean;
  messageThreadId: number | null;
  assignedCategoryIds: string[];
  assignedProductIds?: string[];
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
  parentId?: string | null;
  name: string;
  fallbackEmoji: string;
  sortOrder?: number;
}

export interface ProductOption {
  id: string;
  categoryId: string;
  name: string;
  fallbackEmoji: string;
  fulfillmentMode: FulfillmentMode;
  fulfillmentGroupId?: string | null;
  isActive?: boolean;
}
