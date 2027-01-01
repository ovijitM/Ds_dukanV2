import {
  CreateOrderBotDto,
  OrderBotStatus,
  RotateOrderBotTokenDto,
  UpdateOrderBotDto,
} from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Bot } from 'grammy';
import type { BotFullInfo } from 'grammy/types';
import Redis from 'ioredis';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Model, Types } from 'mongoose';
import { AesGcmService } from '../../../common/crypto/aes-gcm.service';
import { REDIS_CLIENT } from '../../../common/redis/redis.module';
import { AuthenticatedStaff } from '../../../common/auth/current-staff.decorator';
import { AuditService } from '../../audit/audit.service';
import {
  CLOSED_ORDER_STATUSES,
  IOrderBotTelegramClient,
  ORDER_BOT_TELEGRAM_CLIENT,
  OrderBotSafeView,
  OrderBotContext,
  OrderBotUpdateHandler,
  RuntimeOrderBot,
} from './order-bot.types';
import { OrderBot as OrderBotModel, OrderBotDocument } from './schemas/order-bot.schema';

interface BotEvent {
  type: 'BOT_UPDATED';
  botId: string;
}

@Injectable()
export class OrderBotRegistryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrderBotRegistryService.name);
  private readonly runtime = new Map<string, RuntimeOrderBot>();
  private readonly runtimeTokens = new Map<string, string>();
  private readonly polling = new Map<string, Bot<OrderBotContext>>();
  private subscriber?: Redis;
  private updateHandler?: OrderBotUpdateHandler;

  constructor(
    @InjectModel(OrderBotModel.name) private readonly botModel: Model<OrderBotDocument>,
    private readonly aesGcmService: AesGcmService,
    private readonly configService: ConfigService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly auditService: AuditService,
    @Inject(ORDER_BOT_TELEGRAM_CLIENT) private readonly telegram: IOrderBotTelegramClient,
  ) {}

  private notificationsWorker?: import('../../notifications/notifications.worker').NotificationsWorker;

  attachNotificationsWorker(worker: import('../../notifications/notifications.worker').NotificationsWorker): void {
    this.notificationsWorker = worker;
    for (const botId of this.runtimeTokens.keys()) {
      worker.registerBotTokenResolver(botId, () => this.runtimeTokens.get(botId));
      worker.ensureWorkerForBot(botId);
    }
  }

  async onModuleInit(): Promise<void> {
    if (this.configService.get<string>('NODE_ENV') !== 'test') {
      this.subscriber = this.redis.duplicate();
      this.subscriber.on('message', (_channel, raw) => {
        try {
          const event = JSON.parse(raw) as BotEvent;
          if (event.type === 'BOT_UPDATED') void this.reloadFromDatabase(event.botId);
        } catch {
          this.logger.warn('Ignoring malformed order-bots Redis event');
        }
      });
      await this.subscriber.subscribe(this.pubSubChannel());
    }
    await this.reloadFromDatabase();
  }

  async onModuleDestroy(): Promise<void> {
    const bots = Array.from(this.runtime.values());
    this.runtime.clear();
    await Promise.allSettled(bots.map(({ bot }) => Promise.resolve(bot.stop())));
    this.runtimeTokens.clear();
    if (this.subscriber) await this.subscriber.quit().catch(() => undefined);
  }

  registerUpdateHandler(handler: OrderBotUpdateHandler): void {
    this.updateHandler = handler;
    for (const runtime of this.runtime.values()) this.attachUpdateHandler(runtime.bot, runtime.botId);
  }

  listBots(): Promise<OrderBotSafeView[]> {
    return this.botModel.find().sort({ createdAt: -1 }).exec().then((docs) => docs.map((d) => this.safeView(d)));
  }

  async getBotById(id: string): Promise<OrderBotSafeView> {
    return this.safeView(await this.requireBot(id));
  }

  async createBot(dto: CreateOrderBotDto, actor: AuthenticatedStaff): Promise<OrderBotSafeView> {
    const identity = await this.telegram.getMe(dto.token);
    const displayName = dto.name?.trim() || identity.firstName?.trim() || identity.username;
    const webhookSecret = randomBytes(32).toString('hex');
    let created: OrderBotDocument;
    try {
      created = await this.botModel.create({
        name: displayName,
        botTelegramId: String(identity.id),
        botUsername: identity.username,
        tokenEncrypted: this.aesGcmService.encrypt(dto.token),
        webhookSecretEncrypted: this.aesGcmService.encrypt(webhookSecret),
        status: OrderBotStatus.ACTIVE,
        isWebhookEnabled: this.configService.get<string>('BOT_MODE') === 'webhook',
      });
    } catch (error) {
      if (this.isDuplicateKey(error)) throw new ConflictException('This Telegram bot is already registered');
      throw error;
    }

    await this.configureBot(created, dto.token, webhookSecret);
    await this.audit(actor, 'ORDER_BOT_CREATED', created);
    await this.publish({ type: 'BOT_UPDATED', botId: created.id });
    return this.safeView(created);
  }

  async updateBot(id: string, dto: UpdateOrderBotDto, actor: AuthenticatedStaff): Promise<OrderBotSafeView> {
    const doc = await this.requireBot(id);
    const before = this.safeView(doc);
    if (dto.name !== undefined) doc.name = dto.name.trim();
    if (dto.isWebhookEnabled !== undefined) doc.isWebhookEnabled = dto.isWebhookEnabled;
    if (dto.status === OrderBotStatus.INACTIVE) {
      doc.status = OrderBotStatus.INACTIVE;
      await this.stopBot(id, this.aesGcmService.decrypt(doc.tokenEncrypted));
    } else if (dto.status === OrderBotStatus.ACTIVE) {
      doc.status = OrderBotStatus.ACTIVE;
      doc.lastError = null;
    }
    await doc.save();
    if (doc.status === OrderBotStatus.ACTIVE) {
      await this.configureBot(
        doc,
        this.aesGcmService.decrypt(doc.tokenEncrypted),
        this.aesGcmService.decrypt(doc.webhookSecretEncrypted),
        true,
      );
    }
    await this.audit(actor, 'ORDER_BOT_UPDATED', doc, before);
    await this.publish({ type: 'BOT_UPDATED', botId: id });
    return this.safeView(doc);
  }

  async rotateToken(id: string, dto: RotateOrderBotTokenDto, actor: AuthenticatedStaff): Promise<OrderBotSafeView> {
    const doc = await this.requireBot(id);
    const identity = await this.telegram.getMe(dto.token);
    const before = this.safeView(doc);
    const webhookSecret = randomBytes(32).toString('hex');
    doc.botTelegramId = String(identity.id);
    doc.botUsername = identity.username;
    doc.tokenEncrypted = this.aesGcmService.encrypt(dto.token);
    doc.webhookSecretEncrypted = this.aesGcmService.encrypt(webhookSecret);
    doc.lastError = null;
    doc.status = OrderBotStatus.ACTIVE;
    await doc.save();
    await this.configureBot(doc, dto.token, webhookSecret);
    await this.audit(actor, 'ORDER_BOT_TOKEN_ROTATED', doc, before);
    await this.publish({ type: 'BOT_UPDATED', botId: id });
    return this.safeView(doc);
  }

  /** Stops the bot and deletes it with its stored token. Refused while a group or open order uses it. */
  async deleteBot(id: string, actor: AuthenticatedStaff): Promise<{ deleted: true }> {
    const doc = await this.requireBot(id);
    const [group, openOrders] = await Promise.all([
      this.botModel.db.collection('fulfillment_groups').findOne({ orderBotId: doc._id }),
      this.botModel.db.collection('orders').countDocuments({
        assignedOrderBotId: doc._id,
        status: { $nin: CLOSED_ORDER_STATUSES },
      }),
    ]);
    if (group) {
      throw new ConflictException(
        `This bot is still assigned to the group "${String(group.name)}". Unassign it first.`,
      );
    }
    if (openOrders > 0) {
      throw new ConflictException(`This bot still has ${openOrders} open order(s). Finish them first.`);
    }
    await this.stopBot(id, this.aesGcmService.decrypt(doc.tokenEncrypted));
    await this.botModel.deleteOne({ _id: doc._id }).exec();
    await this.audit(actor, 'ORDER_BOT_DELETED', doc, this.safeView(doc));
    await this.publish({ type: 'BOT_UPDATED', botId: id });
    return { deleted: true };
  }

  async testBotHealth(id: string): Promise<OrderBotSafeView> {
    const doc = await this.requireBot(id);
    try {
      const identity = await this.telegram.getMe(this.aesGcmService.decrypt(doc.tokenEncrypted));
      doc.botTelegramId = String(identity.id);
      doc.botUsername = identity.username;
      doc.status = OrderBotStatus.ACTIVE;
      doc.lastError = null;
    } catch (error) {
      doc.status = OrderBotStatus.WEBHOOK_ERROR;
      doc.lastError = this.errorMessage(error);
    }
    doc.lastHealthCheckAt = new Date();
    await doc.save();
    await this.publish({ type: 'BOT_UPDATED', botId: id });
    return this.safeView(doc);
  }

  getRuntimeBot(botId: string): RuntimeOrderBot | null {
    return this.runtime.get(botId) ?? null;
  }

  /** Downloads a Telegram file uploaded to an Order Bot and returns its bytes as base64. */
  async downloadBotFileBase64(botId: string, fileId: string): Promise<string> {
    const runtime = this.runtime.get(botId);
    const token = this.runtimeTokens.get(botId);
    if (!runtime || !token) {
      throw new Error('Order Bot runtime or token is unavailable');
    }
    const file = await runtime.bot.api.getFile(fileId);
    if (!file.file_path) {
      throw new Error('Telegram file_path was not returned');
    }
    const timeoutMs = Number(this.configService.get<string>('TELEGRAM_API_TIMEOUT_MS', '8000')) || 8000;
    const response = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`Failed to download Telegram file (HTTP ${response.status})`);
    }
    const arrayBuffer = await response.arrayBuffer();
    return Buffer.from(arrayBuffer).toString('base64');
  }

  async sendTestMessage(botId: string, chatId: string, html: string, threadId?: number | null): Promise<void> {
    const doc = await this.requireBot(botId);
    if (doc.status !== OrderBotStatus.ACTIVE) throw new BadRequestException('Order Bot is not active');
    await this.telegram.sendTestMessage(
      this.aesGcmService.decrypt(doc.tokenEncrypted), chatId, html, threadId,
    );
  }

  async verifyWebhookSecret(botId: string, providedHeader: string | undefined): Promise<boolean> {
    if (!providedHeader || !Types.ObjectId.isValid(botId)) return false;
    const doc = await this.botModel.findById(botId).exec();
    if (!doc || doc.status !== OrderBotStatus.ACTIVE || !doc.isWebhookEnabled) return false;
    const expected = this.aesGcmService.decrypt(doc.webhookSecretEncrypted);
    const expectedHash = createHash('sha256').update(expected).digest();
    const suppliedHash = createHash('sha256').update(providedHeader).digest();
    return timingSafeEqual(expectedHash, suppliedHash);
  }

  async processUpdate(botId: string, update: unknown): Promise<void> {
    const runtime = this.runtime.get(botId);
    if (!runtime) throw new NotFoundException('Order Bot is not active');
    if (!runtime.bot.isInited()) {
      await runtime.bot.init();
    }
    await runtime.bot.handleUpdate(update as Parameters<Bot<OrderBotContext>['handleUpdate']>[0]);
  }

  async reloadFromDatabase(botId?: string): Promise<void> {
    const filter = botId ? { _id: botId } : {};
    const docs = await this.botModel.find(filter).exec();
    if (botId && docs.length === 0) await this.stopRuntime(botId);
    for (const doc of docs) {
      if (doc.status !== OrderBotStatus.ACTIVE) {
        await this.stopRuntime(doc.id);
        continue;
      }
      const token = this.aesGcmService.decrypt(doc.tokenEncrypted);
      const secret = this.aesGcmService.decrypt(doc.webhookSecretEncrypted);
      await this.configureBot(doc, token, secret);
    }
    if (!botId) {
      const activeIds = new Set(docs.filter((doc) => doc.status === OrderBotStatus.ACTIVE).map((doc) => doc.id));
      for (const currentId of this.runtime.keys()) if (!activeIds.has(currentId)) await this.stopRuntime(currentId);
    }
  }

  async getHealthCounts(): Promise<{ total: number; active: number; webhookError: number }> {
    const [total, active, webhookError] = await Promise.all([
      this.botModel.countDocuments(),
      this.botModel.countDocuments({ status: OrderBotStatus.ACTIVE }),
      this.botModel.countDocuments({ status: OrderBotStatus.WEBHOOK_ERROR }),
    ]);
    return { total, active, webhookError };
  }

  private buildBotInfo(doc: OrderBotDocument): BotFullInfo {
    const numericId = Number(doc.botTelegramId);
    return {
      id: Number.isSafeInteger(numericId) && numericId > 0 ? numericId : 1,
      is_bot: true,
      first_name: doc.name,
      username: doc.botUsername,
      can_join_groups: true,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
      can_connect_to_business: false,
      has_main_web_app: false,
      has_topics_enabled: true,
      allows_users_to_create_topics: false,
      has_topic_sidebar: false,
      can_manage_bots: false,
      supports_join_request_queries: false,
      supports_guest_queries: false,
      needs_inline_query_location: false,
    };
  }

  private async configureBot(doc: OrderBotDocument, token: string, secret: string, force = false): Promise<void> {
    const current = this.runtime.get(doc.id);
    if (current && this.runtimeTokens.get(doc.id) === token && !force) return;
    if (current) await this.stopRuntime(doc.id);
    const bot = new Bot<OrderBotContext>(token, { botInfo: this.buildBotInfo(doc) });
    if (this.updateHandler) this.attachUpdateHandler(bot, doc.id);
    const runtime = {
      botId: doc.id,
      telegramId: doc.botTelegramId,
      username: doc.botUsername,
      bot,
    };
    this.runtime.set(doc.id, runtime);
    this.runtimeTokens.set(doc.id, token);
    if (this.notificationsWorker) {
      this.notificationsWorker.registerBotTokenResolver(doc.id, () => this.runtimeTokens.get(doc.id));
      this.notificationsWorker.ensureWorkerForBot(doc.id);
      return;
    }

    const mode = this.configService.get<string>('BOT_MODE', 'polling').trim().toLowerCase();
    if (doc.isWebhookEnabled || mode === 'webhook') {
      const publicUrl = this.configService.get<string>('API_PUBLIC_URL')?.trim();
      if (!publicUrl) {
        await this.setWebhookError(doc, 'API_PUBLIC_URL is required for Order Bot webhooks');
        return;
      }
      try {
        await this.telegram.setWebhook(token, `${publicUrl.replace(/\/$/, '')}/webhooks/telegram/order-bot/${doc.id}`, secret);
      } catch (error) {
        await this.setWebhookError(doc, this.errorMessage(error));
      }
    } else if (
      mode === 'polling' &&
      this.configService.get<string>('NODE_ENV') !== 'test'
    ) {
      this.polling.set(doc.id, bot);
      void bot.start().catch((error: unknown) => {
        this.logger.error(`Order Bot polling failed id=${doc.id}: ${this.errorMessage(error)}`);
      });
    }
  }

  private async stopBot(id: string, token: string): Promise<void> {
    await this.telegram.deleteWebhook(token).catch(() => undefined);
    await this.stopRuntime(id);
  }

  private attachUpdateHandler(bot: Bot<OrderBotContext>, botId: string): void {
    if (!this.updateHandler) return;
    bot.use(async (ctx, next) => {
      ctx.orderBotId = botId;
      return this.updateHandler!(ctx, next);
    });
  }

  private async stopRuntime(id: string): Promise<void> {
    const runtime = this.runtime.get(id);
    this.runtime.delete(id);
    this.polling.delete(id);
    this.runtimeTokens.delete(id);
    if (runtime) {
      try {
        runtime.bot.stop();
      } catch {
        // Stopping an already-idle grammY instance is harmless.
      }
    }
  }

  private async setWebhookError(doc: OrderBotDocument, message: string): Promise<void> {
    doc.status = OrderBotStatus.WEBHOOK_ERROR;
    doc.lastError = message.slice(0, 500);
    await doc.save();
    await this.stopRuntime(doc.id);
  }

  private async requireBot(id: string): Promise<OrderBotDocument> {
    const doc = await this.botModel.findById(id).exec();
    if (!doc) throw new NotFoundException('Order Bot not found');
    return doc;
  }

  private safeView(doc: OrderBotDocument): OrderBotSafeView {
    return {
      id: doc.id,
      name: doc.name,
      botTelegramId: doc.botTelegramId,
      botUsername: doc.botUsername,
      status: doc.status,
      isWebhookEnabled: doc.isWebhookEnabled,
      lastError: doc.lastError,
      lastHealthCheckAt: doc.lastHealthCheckAt,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  private async publish(event: BotEvent): Promise<void> {
    if (this.configService.get<string>('NODE_ENV') === 'test') return;
    await this.redis.publish(this.pubSubChannel(), JSON.stringify(event));
  }

  private pubSubChannel(): string {
    return this.configService.get<string>('ORDER_BOTS_PUBSUB_CHANNEL', 'order-bots:events');
  }

  private async audit(actor: AuthenticatedStaff, action: string, doc: OrderBotDocument, beforeSnapshot?: OrderBotSafeView): Promise<void> {
    await this.auditService.record({
      staffId: actor.staffId,
      staffEmail: actor.email,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      action,
      module: 'order_bots',
      targetId: doc.id,
      beforeSnapshot,
      afterSnapshot: this.safeView(doc),
    });
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private isDuplicateKey(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
  }
}
