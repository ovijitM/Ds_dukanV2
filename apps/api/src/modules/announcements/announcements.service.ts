import {
  AnnouncementAudience,
  AnnouncementButtonType,
  AnnouncementStatus,
  CreateAnnouncementDto,
  EstimateAudienceDto,
  ListAnnouncementsQueryDto,
  TestAnnouncementDto,
  UserStatus,
} from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Api } from 'grammy';
import type { InlineKeyboardMarkup } from 'grammy/types';
import { FilterQuery, Model, Types } from 'mongoose';
import { toDecimal128 } from '../../common/db/decimal128.util';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { Product, ProductDocument } from '../catalog/schemas/product.schema';
import {
  extractTelegramErrorInfo,
  isTelegramEmojiOrEntity400,
  stripTgEmojiTags,
} from '../notifications/telegram-html.util';
import { User, UserDocument } from '../users/schemas/user.schema';
import { AnnouncementsQueueService } from './announcements-queue.service';
import {
  ANNOUNCEMENT_TELEGRAM_API,
  AnnouncementTelegramApi,
  AnnouncementView,
} from './announcements.types';
import { Announcement, AnnouncementDocument } from './schemas/announcement.schema';

const BATCH_SIZE = 100;
const PROGRESS_FLUSH_EVERY = 10;
const DEFAULT_PACE_MS = 55; // ~18 msg/sec, safely below Telegram 30 msg/sec global cap
const MAX_429_RETRIES = 3;

interface AnnouncementContentPayload {
  messageHtml: string;
  bannerImageUrl?: string | null;
  buttonType: AnnouncementButtonType;
  buttonText?: string | null;
  buttonProductId?: string | null;
  buttonUrl?: string | null;
}

@Injectable()
export class AnnouncementsService {
  private readonly logger = new Logger(AnnouncementsService.name);
  private cachedApi?: { token: string; api: AnnouncementTelegramApi };

  constructor(
    @InjectModel(Announcement.name)
    private readonly announcementModel: Model<AnnouncementDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(Product.name)
    private readonly productModel: Model<ProductDocument>,
    private readonly configService: ConfigService,
    private readonly queueService: AnnouncementsQueueService,
    private readonly auditService: AuditService,
    @Optional()
    @Inject(ANNOUNCEMENT_TELEGRAM_API)
    private readonly injectedTelegramApi?: AnnouncementTelegramApi,
  ) {}

  private toView(doc: AnnouncementDocument): AnnouncementView {
    return {
      id: doc._id.toString(),
      title: doc.title,
      messageHtml: doc.messageHtml,
      bannerImageUrl: doc.bannerImageUrl ?? null,
      audience: doc.audience,
      customTelegramIds: doc.customTelegramIds ?? [],
      buttonType: doc.buttonType,
      buttonText: doc.buttonText ?? null,
      buttonProductId: doc.buttonProductId ? doc.buttonProductId.toString() : null,
      buttonUrl: doc.buttonUrl ?? null,
      status: doc.status,
      totalRecipients: doc.totalRecipients ?? 0,
      sentCount: doc.sentCount ?? 0,
      blockedCount: doc.blockedCount ?? 0,
      failedCount: doc.failedCount ?? 0,
      lastError: doc.lastError ?? null,
      createdByStaffId: doc.createdByStaffId.toString(),
      createdByEmail: doc.createdByEmail,
      startedAt: doc.startedAt ? doc.startedAt.toISOString() : null,
      completedAt: doc.completedAt ? doc.completedAt.toISOString() : null,
      cancelledAt: doc.cancelledAt ? doc.cancelledAt.toISOString() : null,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }

  private resolveTelegramApi(override?: AnnouncementTelegramApi): AnnouncementTelegramApi {
    if (override) return override;
    if (this.injectedTelegramApi) return this.injectedTelegramApi;

    const token = this.configService.get<string>('CUSTOMER_BOT_TOKEN')?.trim();
    if (!token) {
      throw new ServiceUnavailableException('CUSTOMER_BOT_TOKEN is not configured');
    }
    if (this.cachedApi && this.cachedApi.token === token) {
      return this.cachedApi.api;
    }
    const api = new Api(token);
    const adapter: AnnouncementTelegramApi = {
      sendMessage: (chatId, text, other) => api.sendMessage(chatId, text, other),
      sendPhoto: (chatId, photo, other) => api.sendPhoto(chatId, photo, other),
    };
    this.cachedApi = { token, api: adapter };
    return adapter;
  }

  buildInlineKeyboard(payload: AnnouncementContentPayload): InlineKeyboardMarkup | undefined {
    const label = payload.buttonText?.trim();
    if (payload.buttonType === AnnouncementButtonType.NONE || !label) {
      return undefined;
    }
    if (payload.buttonType === AnnouncementButtonType.STORE) {
      return { inline_keyboard: [[{ text: label, callback_data: 'cat:root' }]] };
    }
    if (payload.buttonType === AnnouncementButtonType.PRODUCT && payload.buttonProductId) {
      return {
        inline_keyboard: [[{ text: label, callback_data: `prod:${payload.buttonProductId}` }]],
      };
    }
    if (payload.buttonType === AnnouncementButtonType.URL && payload.buttonUrl) {
      return { inline_keyboard: [[{ text: label, url: payload.buttonUrl }]] };
    }
    return undefined;
  }

  private buildDbAudienceFilter(audience: AnnouncementAudience): FilterQuery<UserDocument> {
    if (audience === AnnouncementAudience.ACTIVE_LAST_30D) {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      return { status: UserStatus.ACTIVE, lastActiveAt: { $gte: thirtyDaysAgo } };
    }
    if (audience === AnnouncementAudience.HAS_BALANCE) {
      return { status: UserStatus.ACTIVE, walletBalance: { $gt: toDecimal128('0') } };
    }
    return { status: UserStatus.ACTIVE };
  }

  private async resolveCustomTelegramIds(rawIds: readonly string[]): Promise<string[]> {
    const unique = Array.from(new Set(rawIds.map((id) => id.trim()).filter(Boolean)));
    if (unique.length === 0) return [];
    const blockedDocs = await this.userModel
      .find({ telegramId: { $in: unique }, status: UserStatus.BLOCKED })
      .select({ telegramId: 1 })
      .lean()
      .exec();
    const blockedSet = new Set(blockedDocs.map((doc) => doc.telegramId));
    return unique.filter((id) => !blockedSet.has(id));
  }

  async estimateAudience(
    dto: EstimateAudienceDto,
  ): Promise<{ audience: AnnouncementAudience; estimatedRecipients: number }> {
    if (dto.audience === AnnouncementAudience.CUSTOM_TELEGRAM_IDS) {
      const ids = await this.resolveCustomTelegramIds(dto.customTelegramIds ?? []);
      return { audience: dto.audience, estimatedRecipients: ids.length };
    }
    const filter = this.buildDbAudienceFilter(dto.audience);
    const estimatedRecipients = await this.userModel.countDocuments(filter).exec();
    return { audience: dto.audience, estimatedRecipients };
  }

  async deliverSingle(
    chatId: string,
    payload: AnnouncementContentPayload,
    apiOverride?: AnnouncementTelegramApi,
  ): Promise<void> {
    const api = this.resolveTelegramApi(apiOverride);
    const replyMarkup = this.buildInlineKeyboard(payload);
    const banner = payload.bannerImageUrl?.trim() || null;

    const sendWithText = async (html: string): Promise<void> => {
      if (banner) {
        await api.sendPhoto(chatId, banner, {
          caption: html,
          parse_mode: 'HTML',
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
      } else {
        await api.sendMessage(chatId, html, {
          parse_mode: 'HTML',
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
      }
    };

    try {
      await sendWithText(payload.messageHtml);
    } catch (err: unknown) {
      if (isTelegramEmojiOrEntity400(err)) {
        const stripped = stripTgEmojiTags(payload.messageHtml);
        if (stripped !== payload.messageHtml) {
          await sendWithText(stripped);
          return;
        }
      }
      throw err;
    }
  }

  async sendTest(
    dto: TestAnnouncementDto,
    actor: AuditActorMeta,
    apiOverride?: AnnouncementTelegramApi,
  ): Promise<{ sent: true; targetTelegramId: string }> {
    if (dto.buttonType === AnnouncementButtonType.PRODUCT && dto.buttonProductId) {
      const exists = await this.productModel.exists({ _id: dto.buttonProductId }).exec();
      if (!exists) {
        throw new NotFoundException('Selected CTA product was not found');
      }
    }

    try {
      await this.deliverSingle(dto.targetTelegramId, dto, apiOverride);
    } catch (err: unknown) {
      const info = extractTelegramErrorInfo(err);
      const detail = info.description || (err instanceof Error ? err.message : String(err));
      if (info.errorCode === 400 || info.errorCode === 403) {
        throw new BadRequestException(`Telegram rejected test message: ${detail}`);
      }
      throw new ServiceUnavailableException(`Failed to send test message: ${detail}`);
    }

    await this.auditService.record({
      ...actor,
      action: 'ANNOUNCEMENT_TEST_SENT',
      module: 'announcements',
      targetId: dto.targetTelegramId,
      afterSnapshot: {
        title: dto.title,
        targetTelegramId: dto.targetTelegramId,
        hasBanner: Boolean(dto.bannerImageUrl?.trim()),
        buttonType: dto.buttonType,
      },
    });

    return { sent: true, targetTelegramId: dto.targetTelegramId };
  }

  async createAndEnqueue(
    dto: CreateAnnouncementDto,
    actor: AuditActorMeta,
  ): Promise<AnnouncementView> {
    if (dto.buttonType === AnnouncementButtonType.PRODUCT && dto.buttonProductId) {
      const exists = await this.productModel.exists({ _id: dto.buttonProductId }).exec();
      if (!exists) {
        throw new NotFoundException('Selected CTA product was not found');
      }
    }

    const customIds =
      dto.audience === AnnouncementAudience.CUSTOM_TELEGRAM_IDS
        ? await this.resolveCustomTelegramIds(dto.customTelegramIds ?? [])
        : [];

    const totalRecipients =
      dto.audience === AnnouncementAudience.CUSTOM_TELEGRAM_IDS
        ? customIds.length
        : await this.userModel.countDocuments(this.buildDbAudienceFilter(dto.audience)).exec();

    if (totalRecipients === 0) {
      throw new BadRequestException('No active recipients match the selected audience');
    }

    const created = await this.announcementModel.create({
      title: dto.title.trim(),
      messageHtml: dto.messageHtml.trim(),
      bannerImageUrl: dto.bannerImageUrl?.trim() || null,
      audience: dto.audience,
      customTelegramIds: customIds,
      buttonType: dto.buttonType,
      buttonText:
        dto.buttonType === AnnouncementButtonType.NONE ? null : (dto.buttonText?.trim() || null),
      buttonProductId:
        dto.buttonType === AnnouncementButtonType.PRODUCT && dto.buttonProductId
          ? new Types.ObjectId(dto.buttonProductId)
          : null,
      buttonUrl:
        dto.buttonType === AnnouncementButtonType.URL ? (dto.buttonUrl?.trim() || null) : null,
      status: AnnouncementStatus.QUEUED,
      totalRecipients,
      sentCount: 0,
      blockedCount: 0,
      failedCount: 0,
      lastError: null,
      createdByStaffId: new Types.ObjectId(actor.staffId),
      createdByEmail: actor.staffEmail,
    });

    const id = created._id.toString();
    await this.auditService.record({
      ...actor,
      action: 'ANNOUNCEMENT_CREATED',
      module: 'announcements',
      targetId: id,
      afterSnapshot: {
        title: created.title,
        audience: created.audience,
        totalRecipients: created.totalRecipients,
        hasBanner: Boolean(created.bannerImageUrl),
        buttonType: created.buttonType,
      },
    });

    await this.queueService.enqueueBroadcast(id);
    return this.toView(created);
  }

  async list(query: ListAnnouncementsQueryDto): Promise<{
    items: AnnouncementView[];
    total: number;
    page: number;
    limit: number;
  }> {
    const filter: FilterQuery<AnnouncementDocument> = {};
    if (query.status) {
      filter.status = query.status;
    }

    const skip = (query.page - 1) * query.limit;
    const [docs, total] = await Promise.all([
      this.announcementModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(query.limit)
        .exec(),
      this.announcementModel.countDocuments(filter).exec(),
    ]);

    return {
      items: docs.map((doc) => this.toView(doc)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async getById(id: string): Promise<AnnouncementView> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException('Announcement not found');
    }
    const doc = await this.announcementModel.findById(id).exec();
    if (!doc) {
      throw new NotFoundException('Announcement not found');
    }
    return this.toView(doc);
  }

  async cancel(id: string, actor: AuditActorMeta): Promise<AnnouncementView> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException('Announcement not found');
    }
    const updated = await this.announcementModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(id),
          status: { $in: [AnnouncementStatus.QUEUED, AnnouncementStatus.SENDING] },
        },
        {
          $set: {
            status: AnnouncementStatus.CANCELLED,
            cancelledAt: new Date(),
          },
        },
        { new: true },
      )
      .exec();

    if (!updated) {
      const existing = await this.announcementModel.findById(id).exec();
      if (!existing) {
        throw new NotFoundException('Announcement not found');
      }
      throw new ConflictException(`Cannot cancel announcement in status ${existing.status}`);
    }

    await this.auditService.record({
      ...actor,
      action: 'ANNOUNCEMENT_CANCELLED',
      module: 'announcements',
      targetId: id,
      afterSnapshot: {
        status: updated.status,
        sentCount: updated.sentCount,
        blockedCount: updated.blockedCount,
        failedCount: updated.failedCount,
      },
    });

    return this.toView(updated);
  }

  private async isCancelled(announcementId: string): Promise<boolean> {
    const doc = await this.announcementModel
      .findById(announcementId)
      .select({ status: 1 })
      .lean()
      .exec();
    return !doc || doc.status === AnnouncementStatus.CANCELLED;
  }

  private async sleep(ms: number): Promise<void> {
    if (ms <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async sendWithRateLimitRetry(
    chatId: string,
    payload: AnnouncementContentPayload,
    api: AnnouncementTelegramApi,
    paceMs: number,
  ): Promise<'sent' | 'blocked' | { failed: string }> {
    let attempts = 0;
    while (attempts <= MAX_429_RETRIES) {
      try {
        await this.deliverSingle(chatId, payload, api);
        return 'sent';
      } catch (err: unknown) {
        const info = extractTelegramErrorInfo(err);
        const isPermanentBlocked =
          info.errorCode === 403 ||
          (info.errorCode === 400 &&
            /chat not found|user is deactivated/i.test(info.description));
        if (isPermanentBlocked) {
          return 'blocked';
        }
        if (info.errorCode === 429 && attempts < MAX_429_RETRIES) {
          const descMatch = info.description.match(/retry after\s+(\d+)/i);
          const retryAfterSec = info.retryAfterSeconds ?? (descMatch ? Number(descMatch[1]) : 2);
          const waitMs =
            paceMs > 0 ? Math.min(60_000, Math.max(1000, Math.ceil((retryAfterSec || 2) * 1000))) : 0;
          attempts += 1;
          await this.sleep(waitMs);
          continue;
        }
        const detail = info.description || (err instanceof Error ? err.message : String(err));
        return { failed: `${info.errorCode ?? 'ERR'}: ${detail}` };
      }
    }
    return { failed: 'Exceeded 429 retry attempts' };
  }

  /** Streams matching recipients in batches, sends paced Telegram messages, and updates live counts. */
  async processBroadcast(
    announcementId: string,
    apiOverride?: AnnouncementTelegramApi,
    options?: { paceMs?: number },
  ): Promise<AnnouncementView | null> {
    if (!Types.ObjectId.isValid(announcementId)) {
      return null;
    }

    const doc = await this.announcementModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(announcementId), status: AnnouncementStatus.QUEUED },
        { $set: { status: AnnouncementStatus.SENDING, startedAt: new Date() } },
        { new: true },
      )
      .exec();

    if (!doc) {
      return null;
    }

    const paceMs =
      options?.paceMs ??
      (this.configService.get<string>('NODE_ENV') === 'test' ? 0 : DEFAULT_PACE_MS);

    let sentCount = 0;
    let blockedCount = 0;
    let failedCount = 0;
    let lastError: string | null = null;
    let processedSinceFlush = 0;
    let cancelled = false;

    const flushProgress = async (): Promise<void> => {
      processedSinceFlush = 0;
      await this.announcementModel
        .updateOne(
          { _id: doc._id },
          { $set: { sentCount, blockedCount, failedCount, lastError } },
        )
        .exec();
    };

    try {
      const api = this.resolveTelegramApi(apiOverride);
      const payload: AnnouncementContentPayload = {
        messageHtml: doc.messageHtml,
        bannerImageUrl: doc.bannerImageUrl,
        buttonType: doc.buttonType,
        buttonText: doc.buttonText,
        buttonProductId: doc.buttonProductId ? doc.buttonProductId.toString() : null,
        buttonUrl: doc.buttonUrl,
      };

      const dispatchChatIds = async (chatIds: string[]): Promise<void> => {
        for (const chatId of chatIds) {
          if (processedSinceFlush >= PROGRESS_FLUSH_EVERY) {
            await flushProgress();
            if (await this.isCancelled(announcementId)) {
              cancelled = true;
              return;
            }
          }

          const outcome = await this.sendWithRateLimitRetry(chatId, payload, api, paceMs);
          if (outcome === 'sent') {
            sentCount += 1;
          } else if (outcome === 'blocked') {
            blockedCount += 1;
          } else {
            failedCount += 1;
            lastError = outcome.failed;
          }
          processedSinceFlush += 1;

          if (paceMs > 0) {
            await this.sleep(paceMs);
          }
        }
      };

      if (doc.audience === AnnouncementAudience.CUSTOM_TELEGRAM_IDS) {
        if (await this.isCancelled(announcementId)) {
          cancelled = true;
        } else {
          await dispatchChatIds(doc.customTelegramIds ?? []);
        }
      } else {
        const baseFilter = this.buildDbAudienceFilter(doc.audience);
        let lastId: Types.ObjectId | null = null;

        while (!cancelled) {
          if (await this.isCancelled(announcementId)) {
            cancelled = true;
            break;
          }

          const batchFilter: FilterQuery<UserDocument> = lastId
            ? { ...baseFilter, _id: { $gt: lastId } }
            : baseFilter;

          const users = await this.userModel
            .find(batchFilter)
            .sort({ _id: 1 })
            .limit(BATCH_SIZE)
            .select({ _id: 1, telegramId: 1 })
            .lean()
            .exec();

          if (users.length === 0) {
            break;
          }

          lastId = users[users.length - 1]._id as Types.ObjectId;
          await dispatchChatIds(users.map((u) => u.telegramId));
          await flushProgress();
        }
      }

      if (processedSinceFlush > 0) {
        await flushProgress();
      }

      if (!cancelled && !(await this.isCancelled(announcementId))) {
        await this.announcementModel
          .updateOne(
            { _id: doc._id, status: AnnouncementStatus.SENDING },
            {
              $set: {
                status: AnnouncementStatus.COMPLETED,
                sentCount,
                blockedCount,
                failedCount,
                lastError,
                completedAt: new Date(),
              },
            },
          )
          .exec();
      }
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      this.logger.error(`Announcement broadcast failed id=${announcementId}: ${detail}`);
      await this.announcementModel
        .updateOne(
          { _id: doc._id },
          {
            $set: {
              status: AnnouncementStatus.FAILED,
              sentCount,
              blockedCount,
              failedCount,
              lastError: detail,
              completedAt: new Date(),
            },
          },
        )
        .exec();
    }

    const finalDoc = await this.announcementModel.findById(doc._id).exec();
    return finalDoc ? this.toView(finalDoc) : null;
  }
}
