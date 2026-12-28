import {
  FulfillmentMode,
  OrderStatus,
  ProductType,
  StaffRole,
} from '@dsdukan/shared';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { GrammyError } from 'grammy';
import { RateLimitError } from 'bullmq';
import RedisMock from 'ioredis-mock';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { REDIS_CLIENT } from '../src/common/redis/redis.module';
import { toDecimal128 } from '../src/common/db/decimal128.util';
import { CategoriesService } from '../src/modules/catalog/categories.service';
import { PackagesService } from '../src/modules/catalog/packages.service';
import { ProductsService } from '../src/modules/catalog/products.service';
import { CUSTOMER_COPY } from '../src/modules/notifications/customer-copy';
import {
  BullMqNotificationTransport,
  InMemoryNotificationTransport,
  NotificationsService,
} from '../src/modules/notifications/notifications.service';
import {
  CUSTOMER_BOT_ID,
  NOTIFICATION_TRANSPORT,
  parseRedisConnectionOptions,
  TELEGRAM_WORKER_LIMITER,
} from '../src/modules/notifications/notifications.types';
import { NotificationsWorker } from '../src/modules/notifications/notifications.worker';
import {
  buildEmojiCallbackButton,
  buildEmojiReplyButton,
  editHtmlWithEmojiFallback,
  escapeHtml,
  isTelegramEmojiOrEntity400,
  renderEmojiTag,
  sendHtmlWithEmojiFallback,
  stripReplyMarkupCustomEmojis,
  stripTgEmojiTags,
  TelegramHtmlApi,
  TelegramSendExtra,
} from '../src/modules/notifications/telegram-html.util';
import { Order } from '../src/modules/orders/schemas/order.schema';
import { OrdersService } from '../src/modules/orders/orders.service';
import { ReferralsService } from '../src/modules/referrals/referrals.service';
import { StaffService } from '../src/modules/staff/staff.service';
import { StockService } from '../src/modules/stock/stock.service';
import { UsersService } from '../src/modules/users/users.service';
import { WalletService } from '../src/modules/wallet/wallet.service';
import { WorkerModule } from '../src/worker.module';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

function makeGrammyError(
  errorCode: number,
  description: string,
  method = 'sendMessage',
  parameters: { retry_after?: number } = {},
): GrammyError {
  return new GrammyError(
    `Call to '${method}' failed!`,
    {
      ok: false,
      error_code: errorCode,
      description,
      parameters,
    },
    method,
    {},
  );
}

describe('Telegram HTML Utility & Safe <tg-emoji> Fallback', () => {
  it('escapes HTML special characters cleanly', () => {
    expect(escapeHtml('<script>&"')).toBe('&lt;script&gt;&amp;&quot;');
    expect(escapeHtml('Normal text 123')).toBe('Normal text 123');
  });

  it('renders <tg-emoji> when customEmojiId is provided and falls back to plain emoji when null/empty', () => {
    expect(renderEmojiTag('5368324170671202286', '💎')).toBe(
      '<tg-emoji emoji-id="5368324170671202286">💎</tg-emoji>',
    );
    expect(renderEmojiTag(null, '💎')).toBe('💎');
    expect(renderEmojiTag(undefined, '💎')).toBe('💎');
    expect(renderEmojiTag('   ', '💎')).toBe('💎');
  });

  it('strips <tg-emoji> tags while preserving inner fallback emoji text', () => {
    const html =
      '<tg-emoji emoji-id="5368324170671202286">💎</tg-emoji> <b>VIP Pass</b> <tg-emoji emoji-id="999">🎮</tg-emoji>';
    expect(stripTgEmojiTags(html)).toBe('💎 <b>VIP Pass</b> 🎮');
  });

  it('detects both GrammyError and plain Telegram 400 emoji/entity errors without matching unrelated errors', () => {
    expect(
      isTelegramEmojiOrEntity400(makeGrammyError(400, 'Bad Request: CUSTOM_EMOJI_INVALID')),
    ).toBe(true);
    expect(
      isTelegramEmojiOrEntity400(makeGrammyError(400, 'Bad Request: BUTTON_CUSTOM_EMOJI_INVALID')),
    ).toBe(true);
    expect(
      isTelegramEmojiOrEntity400({
        ok: false,
        error_code: 400,
        description: 'Bad Request: invalid icon_custom_emoji_id',
      }),
    ).toBe(true);
    expect(
      isTelegramEmojiOrEntity400({
        ok: false,
        error_code: 400,
        description: "Bad Request: can't parse entities: Unsupported start tag",
      }),
    ).toBe(true);
    expect(
      isTelegramEmojiOrEntity400(makeGrammyError(400, 'Bad Request: message is not modified')),
    ).toBe(false);
    expect(isTelegramEmojiOrEntity400(makeGrammyError(500, 'Internal Server Error'))).toBe(false);
  });

  it('buildEmojiReplyButton sets icon_custom_emoji_id and style, and stripReplyMarkupCustomEmojis restores fallback while preserving persistent reply keyboard flags', () => {
    const btn = buildEmojiReplyButton({
      text: 'Top Up Wallet',
      customEmojiId: '5334696226010973598',
      fallbackEmoji: '💳',
      style: 'success',
    });
    expect(btn).toEqual({
      text: 'Top Up Wallet',
      icon_custom_emoji_id: '5334696226010973598',
      style: 'success',
    });

    const extra: TelegramSendExtra = {
      reply_markup: {
        keyboard: [[btn]],
        is_persistent: true,
        resize_keyboard: true,
      },
    };
    const stripped = stripReplyMarkupCustomEmojis(extra);
    expect(stripped.changed).toBe(true);
    expect(stripped.extra?.reply_markup).toEqual({
      keyboard: [[{ text: '💳 Top Up Wallet', style: 'success' }]],
      is_persistent: true,
      resize_keyboard: true,
    });
    // Caller object must remain untouched
    expect(btn.icon_custom_emoji_id).toBe('5334696226010973598');
  });

  it('buildEmojiCallbackButton sets icon_custom_emoji_id without extra keys and stripReplyMarkupCustomEmojis restores fallback without mutating caller', () => {
    const customBtn = buildEmojiCallbackButton({
      text: 'VIP Pass',
      callbackData: 'pkg:1',
      customEmojiId: ' 5368324170671202286 ',
      fallbackEmoji: '💎',
    });
    expect(customBtn).toEqual({
      text: 'VIP Pass',
      callback_data: 'pkg:1',
      icon_custom_emoji_id: '5368324170671202286',
    });
    expect(Object.keys(customBtn).sort()).toEqual([
      'callback_data',
      'icon_custom_emoji_id',
      'text',
    ]);

    const plainBtn = buildEmojiCallbackButton({
      text: 'Home',
      callbackData: 'nav:home',
      customEmojiId: '   ',
      fallbackEmoji: '🏠',
    });
    expect(plainBtn).toEqual({
      text: '🏠 Home',
      callback_data: 'nav:home',
    });
    expect('icon_custom_emoji_id' in plainBtn).toBe(false);

    const extra: TelegramSendExtra = {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[customBtn], [plainBtn]],
      },
    };
    const stripped = stripReplyMarkupCustomEmojis(extra);
    expect(stripped.changed).toBe(true);
    expect(
      stripped.extra?.reply_markup && 'inline_keyboard' in stripped.extra.reply_markup
        ? stripped.extra.reply_markup.inline_keyboard
        : undefined,
    ).toEqual([
      [{ text: '💎 VIP Pass', callback_data: 'pkg:1' }],
      [{ text: '🏠 Home', callback_data: 'nav:home' }],
    ]);
    // Must not mutate caller button/keyboard objects
    expect(customBtn.icon_custom_emoji_id).toBe('5368324170671202286');
    expect(customBtn.text).toBe('VIP Pass');
    expect(
      extra.reply_markup && 'inline_keyboard' in extra.reply_markup
        ? extra.reply_markup.inline_keyboard[0]?.[0]
        : undefined,
    ).toBe(customBtn);

    const noEmojiExtra: TelegramSendExtra = {
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[plainBtn]] },
    };
    const unchanged = stripReplyMarkupCustomEmojis(noEmojiExtra);
    expect(unchanged.changed).toBe(false);
  });

  it('sendHtmlWithEmojiFallback & editHtmlWithEmojiFallback strip both <tg-emoji> and icon_custom_emoji_id on HTTP 400 errors', async () => {
    const customBtn = buildEmojiCallbackButton({
      text: 'Starter Key',
      callbackData: 'pkg:10',
      customEmojiId: '5368324170671202888',
      fallbackEmoji: '🗝️',
    });
    const extra: TelegramSendExtra = {
      reply_markup: { inline_keyboard: [[customBtn]] },
    };

    const sendMessage = vi
      .fn()
      .mockRejectedValueOnce(makeGrammyError(400, 'Bad Request: BUTTON_CUSTOM_EMOJI_INVALID'))
      .mockResolvedValueOnce({ message_id: 301 });

    const api1: TelegramHtmlApi = { sendMessage, editMessageText: vi.fn() };
    const res1 = await sendHtmlWithEmojiFallback(
      api1,
      12345,
      '<tg-emoji emoji-id="5368324170671202888">🗝️</tg-emoji> <b>Keys</b>',
      extra,
    );
    expect(res1).toEqual({ message_id: 301 });
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage).toHaveBeenNthCalledWith(2, 12345, '🗝️ <b>Keys</b>', {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[{ text: '🗝️ Starter Key', callback_data: 'pkg:10' }]],
      },
    });
    // Caller button remained untouched
    expect(customBtn.icon_custom_emoji_id).toBe('5368324170671202888');

    const editMessageText = vi
      .fn()
      .mockRejectedValueOnce({
        ok: false,
        error_code: 400,
        description: 'Bad Request: invalid icon_custom_emoji_id',
      })
      .mockResolvedValueOnce({ message_id: 302 });

    const api2: TelegramHtmlApi = { sendMessage: vi.fn(), editMessageText };
    const res2 = await editHtmlWithEmojiFallback(api2, 12345, 77, '<b>Plain HTML</b>', extra);
    expect(res2).toEqual({ message_id: 302 });
    expect(editMessageText).toHaveBeenCalledTimes(2);
    expect(editMessageText).toHaveBeenNthCalledWith(2, 12345, 77, '<b>Plain HTML</b>', {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[{ text: '🗝️ Starter Key', callback_data: 'pkg:10' }]],
      },
    });

    // Does not retry 400 when neither HTML nor reply_markup has custom emojis
    const plainEdit = vi
      .fn()
      .mockRejectedValueOnce(makeGrammyError(400, 'Bad Request: CUSTOM_EMOJI_INVALID'));
    await expect(
      editHtmlWithEmojiFallback(
        { sendMessage: vi.fn(), editMessageText: plainEdit },
        12345,
        77,
        '<b>No emojis</b>',
      ),
    ).rejects.toThrow(/CUSTOM_EMOJI_INVALID/);
    expect(plainEdit).toHaveBeenCalledTimes(1);
  });

  it('sendHtmlWithEmojiFallback strips <tg-emoji> and retries once on 400 CUSTOM_EMOJI_INVALID / entity errors', async () => {
    const rawHtml = '<tg-emoji emoji-id="5368324170671202286">💎</tg-emoji> <b>Receipt</b>';

    const sendMessageGrammy = vi
      .fn()
      .mockRejectedValueOnce(makeGrammyError(400, 'Bad Request: CUSTOM_EMOJI_INVALID'))
      .mockResolvedValueOnce({ message_id: 101 });

    const api1: TelegramHtmlApi = {
      sendMessage: sendMessageGrammy,
      editMessageText: vi.fn(),
    };

    const res1 = await sendHtmlWithEmojiFallback(api1, 12345, rawHtml);
    expect(res1).toEqual({ message_id: 101 });
    expect(sendMessageGrammy).toHaveBeenCalledTimes(2);
    expect(sendMessageGrammy).toHaveBeenNthCalledWith(1, 12345, rawHtml, { parse_mode: 'HTML' });
    expect(sendMessageGrammy).toHaveBeenNthCalledWith(2, 12345, '💎 <b>Receipt</b>', {
      parse_mode: 'HTML',
    });

    const sendMessagePlain = vi
      .fn()
      .mockRejectedValueOnce({
        ok: false,
        error_code: 400,
        description: "Bad Request: can't parse entities: invalid custom emoji",
      })
      .mockResolvedValueOnce({ message_id: 102 });

    const api2: TelegramHtmlApi = {
      sendMessage: sendMessagePlain,
      editMessageText: vi.fn(),
    };

    const res2 = await sendHtmlWithEmojiFallback(api2, '999', rawHtml);
    expect(res2).toEqual({ message_id: 102 });
    expect(sendMessagePlain).toHaveBeenCalledTimes(2);
    expect(sendMessagePlain).toHaveBeenNthCalledWith(2, '999', '💎 <b>Receipt</b>', {
      parse_mode: 'HTML',
    });
  });

  it('editHtmlWithEmojiFallback strips <tg-emoji> and retries once on 400, and neither wrapper retries 500 errors', async () => {
    const rawHtml = '<tg-emoji emoji-id="5368324170671202286">💎</tg-emoji> Catalog';

    const editMessageText = vi
      .fn()
      .mockRejectedValueOnce(
        makeGrammyError(400, "Bad Request: can't parse entities", 'editMessageText'),
      )
      .mockResolvedValueOnce({ message_id: 202 });

    const api: TelegramHtmlApi = {
      sendMessage: vi.fn().mockRejectedValue(makeGrammyError(500, 'Internal Telegram Error')),
      editMessageText,
    };

    const res = await editHtmlWithEmojiFallback(api, 777, 55, rawHtml);
    expect(res).toEqual({ message_id: 202 });
    expect(editMessageText).toHaveBeenCalledTimes(2);
    expect(editMessageText).toHaveBeenNthCalledWith(2, 777, 55, '💎 Catalog', {
      parse_mode: 'HTML',
    });

    await expect(sendHtmlWithEmojiFallback(api, 777, rawHtml)).rejects.toThrow(/500/);
    expect(api.sendMessage).toHaveBeenCalledTimes(1);

    const edit500 = vi
      .fn()
      .mockRejectedValue(makeGrammyError(500, 'Telegram outage', 'editMessageText'));
    await expect(
      editHtmlWithEmojiFallback(
        { sendMessage: vi.fn(), editMessageText: edit500 },
        777,
        55,
        rawHtml,
      ),
    ).rejects.toThrow(/500/);
    expect(edit500).toHaveBeenCalledTimes(1);
  });
});

describe('CUSTOMER_COPY Dictionary', () => {
  it('formats escaped receipts, refunds, admin adjustments, and referral notices cleanly', () => {
    const receipt = CUSTOMER_COPY.orderReceiptDelivered({
      orderCode: 'ORD-20261204-ABCD',
      productName: 'Game <VIP> & Key',
      packageName: 'Pro "Ultra"',
      quantity: 2,
      totalAmount: '6.0000',
      deliveredItems: ['KEY-<1>&"A"', 'KEY-2'],
    });
    expect(receipt).toContain('ORD-20261204-ABCD');
    expect(receipt).toContain('Game &lt;VIP&gt; &amp; Key');
    expect(receipt).toContain('Pro &quot;Ultra&quot;');
    expect(receipt).toContain('<code>KEY-&lt;1&gt;&amp;&quot;A&quot;</code>');
    expect(receipt).toContain('6.0000 USDT');

    const debitMsg = CUSTOMER_COPY.adminWalletAdjusted({
      direction: 'DEBIT',
      amount: '5.0000',
      balanceAfter: '-2.0000',
      note: 'Chargeback <test>',
    });
    expect(debitMsg).toContain('5.0000 USDT');
    expect(debitMsg).toContain('-2.0000 USDT');
    expect(debitMsg).toContain('Chargeback &lt;test&gt;');
  });
});

describe('BullMqNotificationTransport & NotificationsWorker', () => {
  it('computes per-bot queue names and <25 msg/sec worker limiter configuration', () => {
    expect(BullMqNotificationTransport.queueNameForBot('customer')).toBe('tg-notify-customer');
    expect(BullMqNotificationTransport.queueNameForBot('bot-abc')).toBe('tg-notify-bot-abc');
    expect(TELEGRAM_WORKER_LIMITER).toEqual({ max: 20, duration: 1000 });
    expect(BullMqNotificationTransport.WORKER_LIMITER).toEqual({ max: 20, duration: 1000 });

    const conn = parseRedisConnectionOptions('redis://user:p%40ss@redis.host:6380/3');
    expect(conn).toMatchObject({
      host: 'redis.host',
      port: 6380,
      username: 'user',
      password: 'p@ss',
      db: 3,
      maxRetriesPerRequest: null,
    });
  });

  it('NotificationsWorker.dispatchJob completes cleanly on 403 blocked and translates 429 retry_after into rate-limit signal', async () => {
    const rateLimitSpy = vi.fn().mockResolvedValue(undefined);
    const worker = new NotificationsWorker(
      { get: () => undefined } as never,
      { rateLimitBot: rateLimitSpy } as never,
    );

    const blockedApi: TelegramHtmlApi = {
      sendMessage: vi
        .fn()
        .mockRejectedValue(makeGrammyError(403, 'Forbidden: bot was blocked by the user')),
      editMessageText: vi.fn(),
    };

    await expect(
      worker.dispatchJob(
        {
          id: 'job-403',
          data: {
            botId: CUSTOMER_BOT_ID,
            chatId: '10001',
            html: '<b>Hello</b>',
          },
        },
        blockedApi,
      ),
    ).resolves.toBeUndefined();

    const notModifiedApi: TelegramHtmlApi = {
      sendMessage: vi.fn(),
      editMessageText: vi
        .fn()
        .mockRejectedValue(
          makeGrammyError(400, 'Bad Request: message is not modified', 'editMessageText'),
        ),
    };

    await expect(
      worker.dispatchJob(
        {
          id: 'job-400-not-modified',
          data: {
            botId: CUSTOMER_BOT_ID,
            chatId: '10001',
            html: '<b>Hello</b>',
            action: 'editMessageText',
            messageId: 42,
          },
        },
        notModifiedApi,
      ),
    ).resolves.toBeUndefined();

    const rateLimitedApi: TelegramHtmlApi = {
      sendMessage: vi
        .fn()
        .mockRejectedValue(
          makeGrammyError(429, 'Too Many Requests: retry after 5', 'sendMessage', {
            retry_after: 5,
          }),
        ),
      editMessageText: vi.fn(),
    };

    await expect(
      worker.dispatchJob(
        {
          id: 'job-429',
          data: {
            botId: CUSTOMER_BOT_ID,
            chatId: '10002',
            html: '<b>Hello</b>',
          },
        },
        rateLimitedApi,
      ),
    ).rejects.toThrow(RateLimitError);

    expect(rateLimitSpy).toHaveBeenCalledWith(CUSTOMER_BOT_ID, 5000);

    const chatNotFoundApi: TelegramHtmlApi = {
      sendMessage: vi.fn(),
      editMessageText: vi
        .fn()
        .mockRejectedValueOnce(
          makeGrammyError(400, 'Bad Request: CUSTOM_EMOJI_INVALID', 'editMessageText'),
        )
        .mockResolvedValueOnce({ message_id: 90 }),
    };

    await expect(
      worker.dispatchJob(
        {
          id: 'job-edit-400',
          data: {
            botId: CUSTOMER_BOT_ID,
            chatId: '10003',
            action: 'editMessageText',
            messageId: 90,
            html: '<tg-emoji emoji-id="123">💎</tg-emoji> Updated',
          },
        },
        chatNotFoundApi,
      ),
    ).resolves.toBeUndefined();
    expect(chatNotFoundApi.editMessageText).toHaveBeenCalledTimes(2);
  });

  it('NotificationsWorker.dispatchJob replaces previous tracked order message and persists the new message_id', async () => {
    const worker = new NotificationsWorker({ get: () => undefined } as never);
    let storedMessageId: number | null = 501;
    const getCustomerMessageId = vi.fn(async () => storedMessageId);
    const setCustomerMessageId = vi.fn(async (_orderId: string, msgId: number) => {
      storedMessageId = msgId;
    });
    worker.registerOrderMessageTracker({ getCustomerMessageId, setCustomerMessageId });

    const deleteMessage = vi.fn().mockResolvedValue(true);
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 602 });
    const api: TelegramHtmlApi = {
      sendMessage,
      editMessageText: vi.fn(),
      deleteMessage,
    };

    await worker.dispatchJob(
      {
        id: 'job-replace-1',
        data: {
          botId: CUSTOMER_BOT_ID,
          chatId: '10009',
          html: '<b>Order Delivered</b>',
          replaceMessageId: 400,
          trackOrderCustomerMessage: true,
          metadata: { kind: 'ORDER_DELIVERED', orderId: 'ord-track-1' },
        },
      },
      api,
    );

    // Live tracked message ID (501) wins over stale job payload (400)
    expect(deleteMessage).toHaveBeenCalledWith('10009', 501);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(setCustomerMessageId).toHaveBeenCalledWith('ord-track-1', 602);
    expect(storedMessageId).toBe(602);

    // Tolerates deleteMessage failure (e.g. >48h or already deleted) and still delivers + saves new id
    const failingDeleteApi: TelegramHtmlApi = {
      sendMessage: vi.fn().mockResolvedValue({ message_id: 703 }),
      editMessageText: vi.fn(),
      deleteMessage: vi
        .fn()
        .mockRejectedValue(makeGrammyError(400, 'Bad Request: message to delete not found')),
    };

    await worker.dispatchJob(
      {
        id: 'job-replace-2',
        data: {
          botId: CUSTOMER_BOT_ID,
          chatId: '10009',
          html: '<b>Order Refunded</b>',
          trackOrderCustomerMessage: true,
          metadata: { kind: 'ORDER_REFUNDED', orderId: 'ord-track-1' },
        },
      },
      failingDeleteApi,
    );

    expect(failingDeleteApi.deleteMessage).toHaveBeenCalledWith('10009', 602);
    expect(failingDeleteApi.sendMessage).toHaveBeenCalledTimes(1);
    expect(storedMessageId).toBe(703);
  });
});

describe('Post-Commit Notifications Integration in OrdersService & WalletService (e2e)', () => {
  let ctx: TestApiContext;
  let transport: InMemoryNotificationTransport;
  let notificationsService: NotificationsService;
  let usersService: UsersService;
  let walletService: WalletService;
  let ordersService: OrdersService;
  let categoriesService: CategoriesService;
  let productsService: ProductsService;
  let packagesService: PackagesService;
  let stockService: StockService;
  let orderModel: Model<Order>;

  const actor = { staffId: 'seed-staff-id', staffEmail: 'seed@dsdukan.local' };
  let packageId: string;
  let seedStaffId: string;

  beforeAll(async () => {
    ctx = await createTestApiApp();
    const rawTransport = ctx.app.get(NOTIFICATION_TRANSPORT);
    expect(rawTransport).toBeInstanceOf(InMemoryNotificationTransport);
    transport = rawTransport as InMemoryNotificationTransport;

    notificationsService = ctx.app.get(NotificationsService);
    usersService = ctx.app.get(UsersService);
    walletService = ctx.app.get(WalletService);
    ordersService = ctx.app.get(OrdersService);
    categoriesService = ctx.app.get(CategoriesService);
    productsService = ctx.app.get(ProductsService);
    packagesService = ctx.app.get(PackagesService);
    stockService = ctx.app.get(StockService);
    orderModel = ctx.app.get<Model<Order>>(getModelToken(Order.name));

    const staffService = ctx.app.get(StaffService);
    const createdStaff = await staffService.create(
      {
        email: 'notify-mgr@dsdukan.local',
        name: 'Notify Manager',
        password: 'ManagerPassword123!',
        role: StaffRole.MANAGER,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );
    seedStaffId = createdStaff.id;

    const category = await categoriesService.create(
      {
        name: 'Notification Digital Goods',
        slug: 'notify-digital-goods',
        fallbackEmoji: '🎮',
        sortOrder: 1,
        isActive: true,
      },
      { staffId: seedStaffId, staffEmail: 'notify-mgr@dsdukan.local' },
    );

    const product = await productsService.create(
      {
        categoryId: category.id,
        name: 'Steam <Gift> Card',
        slug: 'steam-gift-card-notify',
        description: 'Instant digital gift card',
        fallbackEmoji: '🎁',
        productType: ProductType.DIGITAL_STOCK,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: true,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
      { staffId: seedStaffId, staffEmail: 'notify-mgr@dsdukan.local' },
    );

    const pkg = await packagesService.create(
      {
        productId: product.id,
        name: '$100 Pack',
        fallbackEmoji: '💎',
        price: '100.0000',
        costPrice: '85.0000',
        minQuantity: 1,
        maxQuantity: 5,
        isActive: true,
        sortOrder: 1,
      },
      { staffId: seedStaffId, staffEmail: 'notify-mgr@dsdukan.local' },
    );
    packageId = pkg.id;

    await stockService.bulkUpload(
      {
        packageId,
        items: [
          'STEAM-KEY-<001>&A',
          'STEAM-KEY-<002>&B',
          'STEAM-KEY-<003>&C',
          'STEAM-KEY-<004>&D',
          'STEAM-KEY-<005>&E',
        ],
      },
      { staffId: seedStaffId, staffEmail: 'notify-mgr@dsdukan.local' },
    );
  });

  afterAll(async () => {
    await ctx?.close();
  });

  beforeEach(() => {
    transport.clear();
  });

  it('enqueues post-commit wallet adjustment, order delivery, 1% referral commission, refund, clawback, and reject alerts', async () => {
    const referrer = await usersService.registerOrLoad(
      { telegramId: '800001', username: 'ref_alice', firstName: 'Alice' },
      undefined,
    );
    const buyer = await usersService.registerOrLoad(
      { telegramId: '800002', username: 'buy_bob', firstName: 'Bob' },
      referrer.user.referralCode,
    );

    const staffActor = { staffId: seedStaffId, staffEmail: 'notify-mgr@dsdukan.local' };

    // 1. Admin credit -> enqueues once, replay does NOT duplicate
    await walletService.adminAdjust(
      {
        userId: buyer.user.id,
        direction: 'CREDIT',
        amount: '250.0000',
        note: 'Top-up <verified>',
        idempotencyKey: 'notify-credit-1',
      },
      staffActor,
    );
    await walletService.adminAdjust(
      {
        userId: buyer.user.id,
        direction: 'CREDIT',
        amount: '250.0000',
        note: 'Top-up <verified>',
        idempotencyKey: 'notify-credit-1',
      },
      staffActor,
    );

    expect(transport.getJobs()).toHaveLength(1);
    expect(transport.getJobs()[0]!.chatId).toBe('800002');
    expect(transport.getJobs()[0]!.html).toContain('250.0000 USDT');
    expect(transport.getJobs()[0]!.html).toContain('Top-up &lt;verified&gt;');

    transport.clear();

    // 2. Admin debit -> positive formatted amount in notice
    await walletService.adminAdjust(
      {
        userId: buyer.user.id,
        direction: 'DEBIT',
        amount: '20.0000',
        note: 'Fee adjust',
        idempotencyKey: 'notify-debit-1',
      },
      staffActor,
    );
    expect(transport.getJobs()).toHaveLength(1);
    expect(transport.getJobs()[0]!.chatId).toBe('800002');
    expect(transport.getJobs()[0]!.html).toContain('20.0000 USDT');
    expect(transport.getJobs()[0]!.html).toContain('230.0000 USDT');

    transport.clear();

    // 3. AUTO_STOCK purchase -> buyer delivery + 1% referrer commission; replay does not re-notify
    const checkout = await ordersService.createAutoStockOrder({
      userId: buyer.user.id,
      dto: {
        packageId,
        quantity: 2,
        customerInputs: {},
        idempotencyKey: 'notify-order-1',
      },
    });
    await ordersService.createAutoStockOrder({
      userId: buyer.user.id,
      dto: {
        packageId,
        quantity: 2,
        customerInputs: {},
        idempotencyKey: 'notify-order-1',
      },
    });

    const checkoutJobs = transport.getJobs();
    expect(checkoutJobs).toHaveLength(2);

    const buyerDeliveryJob = checkoutJobs.find((j) => j.chatId === '800002');
    const refCommissionJob = checkoutJobs.find((j) => j.chatId === '800001');

    expect(buyerDeliveryJob).toBeDefined();
    expect(buyerDeliveryJob!.botId).toBe(CUSTOMER_BOT_ID);
    expect(buyerDeliveryJob!.html).toContain(checkout.order.orderCode);
    expect(buyerDeliveryJob!.html).toContain('Steam &lt;Gift&gt; Card');
    expect(buyerDeliveryJob!.html).toContain('STEAM-KEY-&lt;001&gt;&amp;A');
    expect(buyerDeliveryJob!.html).toContain('200.0000 USDT');

    expect(refCommissionJob).toBeDefined();
    expect(refCommissionJob!.html).toContain(checkout.order.orderCode);
    expect(refCommissionJob!.html).toContain('0.3000 USDT');

    // Weekly payout moves the pending commission into the wallet, so the refund must claw it back
    await ctx.app.get(ReferralsService).distributePendingWeeklyCommissions();
    transport.clear();

    // 4. FULL refund -> buyer refund alert + referrer clawback alert
    await ordersService.refundOrder(
      checkout.order.id,
      { mode: 'FULL', restockItems: false, reason: 'Customer <requested>' },
      staffActor,
    );

    const refundJobs = transport.getJobs();
    expect(refundJobs).toHaveLength(2);

    const buyerRefundJob = refundJobs.find((j) => j.chatId === '800002');
    const refClawbackJob = refundJobs.find((j) => j.chatId === '800001');

    expect(buyerRefundJob).toBeDefined();
    expect(buyerRefundJob!.html).toContain('200.0000 USDT');
    expect(buyerRefundJob!.html).toContain('230.0000 USDT');
    expect(buyerRefundJob!.html).toContain('Customer &lt;requested&gt;');

    expect(refClawbackJob).toBeDefined();
    expect(refClawbackJob!.html).toContain(checkout.order.orderCode);
    expect(refClawbackJob!.html).toContain('0.3000 USDT');

    transport.clear();

    // 5. Reject without refund -> buyer notice with orderCode and reason
    const [manualOrder] = await orderModel.create([
      {
        orderCode: 'ORD-20261204-REJ1',
        idempotencyKey: 'notify-reject-manual-1',
        userId: new Types.ObjectId(buyer.user.id),
        productId: new Types.ObjectId(checkout.order.productId),
        packageId: new Types.ObjectId(packageId),
        quantity: 1,
        unitPrice: toDecimal128(checkout.order.unitPrice),
        totalAmount: toDecimal128(checkout.order.unitPrice),
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        status: OrderStatus.QUEUED_MANUAL,
      },
    ]);
    await ordersService.rejectOrderNoRefund(
      manualOrder!._id.toString(),
      { reason: 'Fraud <policy>' },
      staffActor,
    );

    expect(transport.getJobs()).toHaveLength(1);
    expect(transport.getJobs()[0]!.chatId).toBe('800002');
    expect(transport.getJobs()[0]!.html).toContain('ORD-20261204-REJ1');
    expect(transport.getJobs()[0]!.html).toContain('Fraud &lt;policy&gt;');

    // 6. Enqueue failure after commit must NOT fail or roll back wallet/order ops
    const spy = vi
      .spyOn(notificationsService, 'enqueueCustomerMessage')
      .mockRejectedValueOnce(new Error('Simulated Redis outage'))
      .mockRejectedValueOnce(new Error('Simulated Redis outage for order'));

    const resilientAdj = await walletService.adminAdjust(
      {
        userId: buyer.user.id,
        direction: 'CREDIT',
        amount: '250.0000',
        note: 'Resilience check',
        idempotencyKey: 'notify-resilience-1',
      },
      staffActor,
    );
    expect(resilientAdj.userBalance).toBe('480.0000');

    // 7. Partial refund + post-commit order notification failure resilience
    const secondOrder = await ordersService.createAutoStockOrder({
      userId: buyer.user.id,
      dto: {
        packageId,
        quantity: 2,
        customerInputs: {},
        idempotencyKey: 'notify-order-2',
      },
    });
    expect(secondOrder.order.status).toBe(OrderStatus.COMPLETED);
    spy.mockRestore();

    await ctx.app.get(ReferralsService).distributePendingWeeklyCommissions();
    transport.clear();
    const orderDetail = await ordersService.findById(secondOrder.order.id);
    const firstItemId = orderDetail.stockItems[0]!.id;
    await ordersService.refundOrder(
      secondOrder.order.id,
      {
        mode: 'PARTIAL_ITEMS',
        stockItemIds: [firstItemId],
        restockItems: false,
        reason: 'Partial bad key',
      },
      staffActor,
    );

    const partialJobs = transport.getJobs();
    expect(partialJobs).toHaveLength(2);
    expect(partialJobs.find((j) => j.chatId === '800002')!.html).toContain(
      'Order Partially Refunded',
    );
    expect(partialJobs.find((j) => j.chatId === '800001')!.html).toContain('0.1500 USDT');
  });

  it('boots and closes WorkerModule cleanly with NotificationsWorker registered', async () => {
    const workerModuleRef = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(REDIS_CLIENT)
      .useValue(new RedisMock())
      .compile();

    await workerModuleRef.init();
    const resolvedWorker = workerModuleRef.get(NotificationsWorker);
    const resolvedNotifications = workerModuleRef.get(NotificationsService);
    expect(resolvedWorker).toBeInstanceOf(NotificationsWorker);
    expect(resolvedNotifications).toBeInstanceOf(NotificationsService);
    await workerModuleRef.close();
  });
});
