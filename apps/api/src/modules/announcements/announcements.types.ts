import {
  AnnouncementAudience,
  AnnouncementButtonType,
  AnnouncementStatus,
} from '@dsdukan/shared';
import type { InlineKeyboardMarkup } from 'grammy/types';

export const ANNOUNCEMENTS_QUEUE = 'announcements';
export const ANNOUNCEMENTS_DISPATCH_JOB = 'announcement-dispatch';
export const ANNOUNCEMENTS_QUEUE_TRANSPORT = 'ANNOUNCEMENTS_QUEUE_TRANSPORT';
export const ANNOUNCEMENT_TELEGRAM_API = 'ANNOUNCEMENT_TELEGRAM_API';

export interface AnnouncementJob {
  announcementId: string;
}

export interface AnnouncementQueueTransport {
  enqueue(announcementId: string): Promise<void>;
  close?(): Promise<void>;
}

export interface AnnouncementTelegramApi {
  sendMessage(
    chatId: number | string,
    text: string,
    other?: {
      parse_mode?: 'HTML';
      reply_markup?: InlineKeyboardMarkup;
    },
  ): Promise<unknown>;
  sendPhoto(
    chatId: number | string,
    photo: string,
    other?: {
      caption?: string;
      parse_mode?: 'HTML';
      reply_markup?: InlineKeyboardMarkup;
    },
  ): Promise<unknown>;
}

export interface AnnouncementView {
  id: string;
  title: string;
  messageHtml: string;
  bannerImageUrl: string | null;
  audience: AnnouncementAudience;
  customTelegramIds: string[];
  buttonType: AnnouncementButtonType;
  buttonText: string | null;
  buttonProductId: string | null;
  buttonUrl: string | null;
  status: AnnouncementStatus;
  totalRecipients: number;
  sentCount: number;
  blockedCount: number;
  failedCount: number;
  lastError: string | null;
  createdByStaffId: string;
  createdByEmail: string;
  startedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}
