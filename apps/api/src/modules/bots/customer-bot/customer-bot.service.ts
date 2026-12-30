import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Bot, session } from 'grammy';
import type { BotFullInfo, Update } from 'grammy/types';
import Redis from 'ioredis';
import { REDIS_CLIENT } from '../../../common/redis/redis.module';
import { CategoriesService } from '../../catalog/categories.service';
import { PackagesService } from '../../catalog/packages.service';
import { ProductsService } from '../../catalog/products.service';
import { OrdersService } from '../../orders/orders.service';
import { PaymentsService } from '../../payments/payments.service';
import { FulfillmentService } from '../../fulfillment/fulfillment.service';
import { ManualFulfillmentService } from '../../fulfillment/manual-fulfillment.service';
import { FulfillmentGroupsService } from '../order-bots/fulfillment-groups.service';
import { SupportService } from '../../support/support.service';
import { SettingsService } from '../../settings/settings.service';
import { UsersService } from '../../users/users.service';
import { WalletService } from '../../wallet/wallet.service';
import {
  createInitialCustomerSession,
  CustomerBotContext,
  CustomerSessionData,
} from './customer-bot.context';
import { registerCustomerBotHandlers } from './customer-bot.handlers';
import { RedisSessionStorage } from './redis-session.storage';

const TEST_BOT_INFO: BotFullInfo = {
  id: 999000111,
  is_bot: true,
  first_name: 'DSDukan Test Bot',
  username: 'dsdukan_test_bot',
  can_join_groups: false,
  can_read_all_group_messages: false,
  supports_guest_queries: false,
  supports_inline_queries: false,
  needs_inline_query_location: false,
  can_connect_to_business: false,
  has_main_web_app: false,
  has_topics_enabled: false,
  allows_users_to_create_topics: false,
  has_topic_sidebar: false,
  can_manage_bots: false,
  supports_join_request_queries: false,
};

@Injectable()
export class CustomerBotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CustomerBotService.name);
  private readonly sessionStorage: RedisSessionStorage<CustomerSessionData>;
  private bot: Bot<CustomerBotContext> | null = null;

  constructor(
    private readonly configService: ConfigService,
    @Inject(REDIS_CLIENT) redis: Redis,
    private readonly usersService: UsersService,
    private readonly walletService: WalletService,
    private readonly categoriesService: CategoriesService,
    private readonly productsService: ProductsService,
    private readonly packagesService: PackagesService,
    private readonly ordersService: OrdersService,
    private readonly settingsService: SettingsService,
    @Optional() private readonly paymentsService?: PaymentsService,
    @Optional() private readonly fulfillmentService?: FulfillmentService,
    @Optional() private readonly manualFulfillmentService?: ManualFulfillmentService,
    @Optional() private readonly fulfillmentGroupsService?: FulfillmentGroupsService,
    @Optional() private readonly supportService?: SupportService,
  ) {
    this.sessionStorage = new RedisSessionStorage<CustomerSessionData>(redis);
  }

  /** Returns the active grammY Customer Bot instance, or null when disabled. */
  getBot(): Bot<CustomerBotContext> | null {
    return this.bot;
  }

  /** Processes a single incoming Telegram Update through grammY middleware and handlers. */
  async processUpdate(update: Update): Promise<void> {
    if (!this.bot) {
      this.logger.warn(
        `Ignored Telegram update ${update.update_id}: CUSTOMER_BOT_TOKEN is not configured`,
      );
      return;
    }

    if (!this.bot.isInited()) {
      await this.bot.init();
    }

    try {
      await this.bot.handleUpdate(update);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Failed processing Telegram update ${update.update_id}: ${message}`);
      if (this.configService.get<string>('NODE_ENV') === 'test') {
        throw err;
      }
    }
  }

  async onModuleInit(): Promise<void> {
    const token = this.configService.get<string>('CUSTOMER_BOT_TOKEN')?.trim() ?? '';
    if (!token) {
      this.bot = null;
      this.logger.warn('CUSTOMER_BOT_TOKEN is not configured; Main Customer Bot is disabled.');
      return;
    }

    const nodeEnv = this.configService.get<string>('NODE_ENV');
    const isTest = nodeEnv === 'test';
    const bot = new Bot<CustomerBotContext>(token, isTest ? { botInfo: TEST_BOT_INFO } : undefined);

    bot.use(
      session({
        storage: this.sessionStorage,
        initial: createInitialCustomerSession,
        getSessionKey: (ctx) => {
          const id = ctx.from?.id ?? ctx.chatId;
          return id !== undefined ? String(id) : undefined;
        },
      }),
    );

    bot.catch((err) => {
      const updateId = err.ctx?.update?.update_id ?? 'unknown';
      const detail = err.error instanceof Error ? err.error.message : String(err.error);
      this.logger.error(`Unhandled grammY error on update=${updateId}: ${detail}`);
    });

    const requiredChannelEnabled =
      !isTest &&
      (this.configService.get<string>('REQUIRED_CHANNEL_ENABLED') ?? 'true')
        .trim()
        .toLowerCase() !== 'false';
    const requiredChannelChatId =
      this.configService.get<string>('REQUIRED_CHANNEL_CHAT_ID')?.trim() || '@dsdukantopup';
    const requiredChannelUrl =
      this.configService.get<string>('REQUIRED_CHANNEL_URL')?.trim() ||
      'https://t.me/dsdukantopup';

    registerCustomerBotHandlers(bot, {
      usersService: this.usersService,
      walletService: this.walletService,
      categoriesService: this.categoriesService,
      productsService: this.productsService,
      packagesService: this.packagesService,
      ordersService: this.ordersService,
      settingsService: this.settingsService,
      paymentsService: this.paymentsService!,
      fulfillmentService: this.fulfillmentService,
      manualFulfillmentService: this.manualFulfillmentService,
      fulfillmentGroupsService: this.fulfillmentGroupsService,
      supportService: this.supportService,
      requiredChannel: {
        enabled: requiredChannelEnabled,
        chatId: requiredChannelChatId,
        url: requiredChannelUrl,
        label: requiredChannelChatId,
      },
    });

    this.bot = bot;

    if (isTest) {
      return;
    }

    await bot.api
      .setMyCommands([
        { command: 'start', description: 'Open store main menu' },
        { command: 'menu', description: 'Show main menu' },
        { command: 'search', description: 'Search games & products' },
        { command: 'support', description: 'Contact customer support' },
        { command: 'cancel', description: 'Cancel current action' },
      ])
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Failed setting Telegram bot Menu commands: ${message}`);
      });

    const botMode = (this.configService.get<string>('BOT_MODE') || 'polling').trim().toLowerCase();
    if (botMode === 'webhook') {
      await bot.init();
      const webhookUrl = this.configService.get<string>('CUSTOMER_BOT_WEBHOOK_URL')?.trim();
      const webhookSecret = this.configService.get<string>('CUSTOMER_BOT_WEBHOOK_SECRET')?.trim();
      if (webhookUrl) {
        await bot.api.setWebhook(
          webhookUrl,
          webhookSecret ? { secret_token: webhookSecret } : undefined,
        );
        this.logger.log(`Customer bot webhook registered at ${webhookUrl}`);
      } else {
        this.logger.warn('BOT_MODE=webhook without CUSTOMER_BOT_WEBHOOK_URL; skipping setWebhook.');
      }
      return;
    }

    void bot
      .start({
        onStart: (botInfo) => {
          this.logger.log(`Customer bot long polling started as @${botInfo.username}`);
        },
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.error(`Customer bot polling stopped with error: ${message}`);
      });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.bot && this.bot.isRunning()) {
      await this.bot.stop().catch(() => undefined);
    }
    this.bot = null;
  }
}
