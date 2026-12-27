import { tgEmoji, UI_EMOJI_IDS } from '../src/modules/notifications/custom-emojis';
import { stripTgEmojiTags } from '../src/modules/notifications/telegram-html.util';
import {
  FulfillmentMode,
  InputFieldType,
  OrderStatus,
  ProductType,
  StaffRole,
  UserStatus,
  WalletTxType,
} from '@dsdukan/shared';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Api, Bot, type Transformer } from 'grammy';
import type { InlineKeyboardMarkup, Update } from 'grammy/types';
import RedisMock from 'ioredis-mock';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomerBotService } from '../src/modules/bots/customer-bot/customer-bot.service';
import { RedisSessionStorage } from '../src/modules/bots/customer-bot/redis-session.storage';
import { CategoriesService } from '../src/modules/catalog/categories.service';
import { PackagesService } from '../src/modules/catalog/packages.service';
import { ProductsService } from '../src/modules/catalog/products.service';
import { Order } from '../src/modules/orders/schemas/order.schema';
import { SettingsService } from '../src/modules/settings/settings.service';
import { StaffService } from '../src/modules/staff/staff.service';
import { StockService } from '../src/modules/stock/stock.service';
import { UsersService } from '../src/modules/users/users.service';
import { WalletService } from '../src/modules/wallet/wallet.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

interface CapturedApiCall {
  method: string;
  payload: Record<string, unknown>;
}

const BOT_TOKEN = '123456:TEST_TOKEN';
const WEBHOOK_SECRET = 'wh-secret-32chars';

function flattenKeyboardTexts(markup: InlineKeyboardMarkup | undefined): string[] {
  if (!markup?.inline_keyboard) {
    return [];
  }
  return markup.inline_keyboard.flatMap((row) => row.map((btn) => btn.text));
}

function flattenKeyboardButtons(
  markup: InlineKeyboardMarkup | undefined,
): Array<{ text: string; callback_data?: string; icon_custom_emoji_id?: string }> {
  if (!markup?.inline_keyboard) {
    return [];
  }
  return markup.inline_keyboard.flatMap((row) =>
    row.map((btn) => ({
      text: btn.text,
      callback_data: 'callback_data' in btn ? btn.callback_data : undefined,
      icon_custom_emoji_id: 'icon_custom_emoji_id' in btn ? btn.icon_custom_emoji_id : undefined,
    })),
  );
}

function flattenCallbackData(markup: InlineKeyboardMarkup | undefined): string[] {
  if (!markup?.inline_keyboard) {
    return [];
  }
  return markup.inline_keyboard.flatMap((row) =>
    row
      .map((btn) => ('callback_data' in btn ? btn.callback_data : undefined))
      .filter((d): d is string => typeof d === 'string'),
  );
}

describe('CustomerBot (grammY + Redis FSM, Webhook Secret, Storefront & Checkout) (e2e)', () => {
  let ctx: TestApiContext;
  let customerBotService: CustomerBotService;
  let usersService: UsersService;
  let walletService: WalletService;
  let categoriesService: CategoriesService;
  let productsService: ProductsService;
  let packagesService: PackagesService;
  let stockService: StockService;
  let settingsService: SettingsService;
  let orderModel: Model<Order>;
  let redis: InstanceType<typeof RedisMock>;

  const apiCalls: CapturedApiCall[] = [];
  let simulateEmoji400Once = false;
  let nextUpdateId = 1000;
  let nextMessageId = 5000;

  let seedStaffId: string;
  const actor = { staffId: 'seed-staff-id', staffEmail: 'bot-seed@dsdukan.local' };

  let rootCatId: string;
  let subCatId: string;
  let cheapProdId: string;
  let cheapPkgId: string;
  let inputProdId: string;
  let inputPkgId: string;
  let manualProdId: string;
  let manualPkgId: string;

  const userATgId = 900001;
  const userBTgId = 900002;
  const userCTgId = 900003;

  function makeTextUpdate(userId: number, text: string, firstName = 'Customer'): Update {
    nextUpdateId += 1;
    nextMessageId += 1;
    return {
      update_id: nextUpdateId,
      message: {
        message_id: nextMessageId,
        date: Math.floor(Date.now() / 1000),
        chat: { id: userId, type: 'private', first_name: firstName },
        from: { id: userId, is_bot: false, first_name: firstName, username: `user_${userId}` },
        text,
        entities: text.startsWith('/')
          ? [{ offset: 0, length: text.split(' ')[0]!.length, type: 'bot_command' }]
          : undefined,
      },
    };
  }

  function makeCallbackUpdate(userId: number, data: string, messageId = 7000): Update {
    nextUpdateId += 1;
    return {
      update_id: nextUpdateId,
      callback_query: {
        id: `cbq-${nextUpdateId}`,
        from: { id: userId, is_bot: false, first_name: 'Customer', username: `user_${userId}` },
        chat_instance: `ci-${userId}`,
        data,
        message: {
          message_id: messageId,
          date: Math.floor(Date.now() / 1000),
          chat: { id: userId, type: 'private', first_name: 'Customer' },
          text: 'previous screen',
        },
      },
    };
  }

  async function sendWebhook(update: Update, secret = WEBHOOK_SECRET) {
    return ctx.app.inject({
      method: 'POST',
      url: '/webhooks/telegram/customer',
      headers: {
        'x-telegram-bot-api-secret-token': secret,
      },
      payload: update,
    });
  }

  function getMessageCalls() {
    return apiCalls.filter(
      (c) => c.method === 'sendMessage' || c.method === 'editMessageText',
    );
  }

  function getLastMessageCall() {
    const msgs = getMessageCalls();
    return msgs[msgs.length - 1];
  }

  beforeAll(async () => {
    ctx = await createTestApiApp({
      env: {
        CUSTOMER_BOT_TOKEN: BOT_TOKEN,
        CUSTOMER_BOT_WEBHOOK_SECRET: WEBHOOK_SECRET,
        BOT_MODE: 'webhook',
      },
    });

    customerBotService = ctx.app.get(CustomerBotService);
    usersService = ctx.app.get(UsersService);
    walletService = ctx.app.get(WalletService);
    categoriesService = ctx.app.get(CategoriesService);
    productsService = ctx.app.get(ProductsService);
    packagesService = ctx.app.get(PackagesService);
    stockService = ctx.app.get(StockService);
    settingsService = ctx.app.get(SettingsService);
    orderModel = ctx.app.get<Model<Order>>(getModelToken(Order.name));
    redis = ctx.app.get('REDIS_CLIENT');

    const bot = customerBotService.getBot();
    expect(bot).not.toBeNull();

    const interceptor: Transformer = async (_prev, method, payload) => {
      const recordPayload = (payload ?? {}) as Record<string, unknown>;
      apiCalls.push({ method, payload: recordPayload });

      if (
        simulateEmoji400Once &&
        (method === 'sendMessage' || method === 'editMessageText') &&
        ((typeof recordPayload.text === 'string' && recordPayload.text.includes('<tg-emoji')) ||
          JSON.stringify(recordPayload.reply_markup ?? {}).includes('icon_custom_emoji_id'))
      ) {
        simulateEmoji400Once = false;
        return {
          ok: false,
          error_code: 400,
          description: 'Bad Request: CUSTOM_EMOJI_INVALID',
        } as never;
      }

      if (method === 'answerCallbackQuery' || method === 'deleteMessage') {
        return { ok: true, result: true } as never;
      }

      nextMessageId += 1;
      const chatId = Number(recordPayload.chat_id ?? 1);
      return {
        ok: true,
        result: {
          message_id:
            method === 'editMessageText' && typeof recordPayload.message_id === 'number'
              ? recordPayload.message_id
              : nextMessageId,
          date: Math.floor(Date.now() / 1000),
          chat: { id: chatId, type: 'private', first_name: 'Customer' },
          text: String(recordPayload.text ?? ''),
        },
      } as never;
    };

    bot!.api.config.use(interceptor);

    const staffService = ctx.app.get(StaffService);
    const createdStaff = await staffService.create(
      {
        email: 'bot-mgr@dsdukan.local',
        name: 'Bot Manager',
        password: 'ManagerPassword123!',
        role: StaffRole.MANAGER,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );
    seedStaffId = createdStaff.id;
    const staffActor = { staffId: seedStaffId, staffEmail: 'bot-mgr@dsdukan.local' };

    const rootCat = await categoriesService.create(
      {
        name: 'Premium <Gaming> Store',
        slug: 'premium-gaming-store',
        customEmojiId: '5368324170671202286',
        fallbackEmoji: '🎮',
        sortOrder: 1,
        isActive: true,
      },
      staffActor,
    );
    rootCatId = rootCat.id;

    const subCat = await categoriesService.create(
      {
        parentId: rootCat.id,
        name: 'Sub Arcade',
        slug: 'sub-arcade',
        fallbackEmoji: '🕹️',
        sortOrder: 1,
        isActive: true,
      },
      staffActor,
    );
    subCatId = subCat.id;

    // Seed extra products in rootCat to test pagination (> 8 items)
    for (let i = 1; i <= 12; i += 1) {
      await productsService.create(
        {
          categoryId: rootCat.id,
          name: `Filler Game ${i}`,
          slug: `filler-game-${i}`,
          description: '',
          fallbackEmoji: '🎲',
          productType: ProductType.DIGITAL_STOCK,
          fulfillmentMode: FulfillmentMode.AUTO_STOCK,
          referralCommissionEnabled: true,
          autoRefundOnApiReject: true,
          inputSchema: [],
          isActive: true,
          sortOrder: 50 + i,
        },
        staffActor,
      );
    }

    const cheapProd = await productsService.create(
      {
        categoryId: rootCat.id,
        name: 'Quick <Key> Vault',
        slug: 'quick-key-vault',
        customEmojiId: '5368324170671202999',
        fallbackEmoji: '💎',
        description: 'Instant automated license keys',
        productType: ProductType.DIGITAL_STOCK,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: true,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    cheapProdId = cheapProd.id;

    const cheapPkg = await packagesService.create(
      {
        productId: cheapProd.id,
        name: 'Starter Key',
        customEmojiId: '5368324170671202888',
        fallbackEmoji: '🗝️',
        price: '1.5000',
        costPrice: '1.0000',
        minQuantity: 1,
        maxQuantity: 10,
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    cheapPkgId = cheapPkg.id;

    await stockService.bulkUpload(
      {
        packageId: cheapPkg.id,
        items: ['QUICK-KEY-01', 'QUICK-KEY-02', 'QUICK-KEY-03', 'QUICK-KEY-04'],
      },
      staffActor,
    );

    const inputProd = await productsService.create(
      {
        categoryId: rootCat.id,
        name: 'Pro Top-Up Voucher',
        slug: 'pro-topup-voucher',
        fallbackEmoji: '🎫',
        description: 'Requires UID & Secret PIN',
        productType: ProductType.DIGITAL_STOCK,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: true,
        inputSchema: [
          {
            key: 'player_uid',
            label: 'Player UID',
            type: InputFieldType.NUMBER,
            required: true,
            validationRegex: '^[0-9]{6,10}$',
            placeholder: '6 to 10 digits',
            isSensitive: false,
            stepOrder: 1,
          },
          {
            key: 'secret_pin',
            label: 'Secret PIN',
            type: InputFieldType.PASSWORD,
            required: true,
            validationRegex: '^[A-Z0-9]{4,8}$',
            placeholder: '4-8 uppercase alphanumeric',
            isSensitive: true,
            stepOrder: 2,
          },
        ],
        isActive: true,
        sortOrder: 2,
      },
      staffActor,
    );
    inputProdId = inputProd.id;

    const inputPkg = await packagesService.create(
      {
        productId: inputProd.id,
        name: 'Gold Bundle',
        fallbackEmoji: '🏆',
        price: '10.0000',
        costPrice: '8.5000',
        minQuantity: 1,
        maxQuantity: 3,
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    inputPkgId = inputPkg.id;

    await stockService.bulkUpload(
      {
        packageId: inputPkg.id,
        items: ['GOLD-CODE-1', 'GOLD-CODE-2', 'GOLD-CODE-3', 'GOLD-CODE-4', 'GOLD-CODE-5'],
      },
      staffActor,
    );

    const manualProd = await productsService.create(
      {
        categoryId: rootCat.id,
        name: 'Manual VIP Pass',
        slug: 'manual-vip-pass',
        fallbackEmoji: '🛡️',
        description: 'Handled by manual operators',
        productType: ProductType.MANUAL_DIRECT,
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: true,
        inputSchema: [],
        isActive: true,
        sortOrder: 3,
      },
      staffActor,
    );
    manualProdId = manualProd.id;

    const manualPkg = await packagesService.create(
      {
        productId: manualProd.id,
        name: 'Monthly VIP',
        fallbackEmoji: '👑',
        price: '5.0000',
        costPrice: '4.0000',
        minQuantity: 1,
        maxQuantity: 1,
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    manualPkgId = manualPkg.id;

    // Inactive category and product must stay hidden from customers
    await categoriesService.create(
      {
        name: 'Hidden Category',
        slug: 'hidden-category',
        fallbackEmoji: '🙈',
        sortOrder: 99,
        isActive: false,
      },
      staffActor,
    );
    await productsService.create(
      {
        categoryId: rootCat.id,
        name: 'Hidden Product',
        slug: 'hidden-product',
        description: '',
        fallbackEmoji: '🫥',
        productType: ProductType.DIGITAL_STOCK,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: true,
        inputSchema: [],
        isActive: false,
        sortOrder: 99,
      },
      staffActor,
    );
  });

  afterAll(async () => {
    await ctx?.close();
  });

  beforeEach(() => {
    apiCalls.length = 0;
    simulateEmoji400Once = false;
  });

  it('rejects missing or mismatched webhook secret token with 401 and accepts valid secret with 200', async () => {
    const update = makeTextUpdate(userATgId, '/start', 'Alice');

    const missingSecretRes = await ctx.app.inject({
      method: 'POST',
      url: '/webhooks/telegram/customer',
      payload: update,
    });
    expect(missingSecretRes.statusCode).toBe(401);

    const wrongSecretRes = await sendWebhook(update, 'wrong-secret');
    expect(wrongSecretRes.statusCode).toBe(401);

    const okRes = await sendWebhook(update, WEBHOOK_SECRET);
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toEqual({ ok: true });

    const userA = await usersService.findByTelegramId(String(userATgId));
    expect(userA).not.toBeNull();
    expect(userA!.walletBalance).toBe('0.0000');

    const reply = getLastMessageCall()!;
    expect(reply.method).toBe('sendMessage');
    expect(String(reply.payload.text)).toContain('0.0000 USDT');
    expect(String(reply.payload.text)).toContain(userA!.referralCode);

    const markup = reply.payload.reply_markup as InlineKeyboardMarkup;
    const buttonLabels = flattenKeyboardTexts(markup);
    expect(buttonLabels.length).toBeGreaterThanOrEqual(4);
    for (const label of buttonLabels) {
      expect(label).not.toContain('<tg-emoji');
    }

    // Surrounding whitespace on CUSTOMER_BOT_WEBHOOK_SECRET still accepts Telegram's trimmed secret header cleanly
    const configService = ctx.app.get(ConfigService);
    const origGet = configService.get.bind(configService);
    const configSpy = vi.spyOn(configService, 'get').mockImplementation(((
      key: string,
      defaultVal?: unknown,
    ) =>
      key === 'CUSTOMER_BOT_WEBHOOK_SECRET'
        ? `  ${WEBHOOK_SECRET}\n`
        : origGet(key, defaultVal)) as ConfigService['get']);
    try {
      const trimmedOkRes = await sendWebhook(
        makeTextUpdate(userATgId, '/menu', 'Alice'),
        WEBHOOK_SECRET,
      );
      expect(trimmedOkRes.statusCode).toBe(200);

      const badSecretRes = await sendWebhook(
        makeTextUpdate(userATgId, '/menu', 'Alice'),
        'wrong-secret',
      );
      expect(badSecretRes.statusCode).toBe(401);
    } finally {
      configSpy.mockRestore();
    }
  });

  it('registers referred user via /start ref_<code > and ignores subsequent referral overwrite attempts', async () => {
    const userA = (await usersService.findByTelegramId(String(userATgId)))!;
    const userC = await usersService.registerOrLoad({
      telegramId: String(userCTgId),
      firstName: 'Charlie',
      username: 'charlie_c',
    });

    const refStartRes = await sendWebhook(
      makeTextUpdate(userBTgId, `/start ref_${userA.referralCode}`, 'Bob'),
    );
    expect(refStartRes.statusCode).toBe(200);

    const userB = (await usersService.findByTelegramId(String(userBTgId)))!;
    expect(userB.referredBy).toBe(userA.id);
    expect(String(getLastMessageCall()!.payload.text)).toContain('Referral code linked');

    // Attempt overwrite with User C's referral code
    const overwriteRes = await sendWebhook(
      makeTextUpdate(userBTgId, `/start ref_${userC.user.referralCode}`, 'Bob'),
    );
    expect(overwriteRes.statusCode).toBe(200);

    const userBAfter = (await usersService.findByTelegramId(String(userBTgId)))!;
    expect(userBAfter.referredBy).toBe(userA.id);
  });

  it('supports pure-text HTML browsing with <tg-emoji>, 400 CUSTOM_EMOJI_INVALID retry, qty clamping, and Phase 3/4 non-AUTO_STOCK fallback', async () => {
    await sendWebhook(makeCallbackUpdate(userATgId, 'cat:root'));
    let last = getLastMessageCall()!;
    expect(last.payload.parse_mode).toBe('HTML');
    expect(String(last.payload.text)).toContain('Discover Products');
    expect(String(last.payload.text)).not.toContain('Hidden Category');
    for (const label of flattenKeyboardTexts(last.payload.reply_markup as InlineKeyboardMarkup)) {
      expect(label).not.toContain('<tg-emoji');
    }
    const rootButtons = flattenKeyboardButtons(last.payload.reply_markup as InlineKeyboardMarkup);
    const rootCatBtn = rootButtons.find((b) => b.callback_data === `cat:${rootCatId}:1`);
    expect(rootCatBtn).toEqual({
      text: 'Premium <Gaming> Store',
      callback_data: `cat:${rootCatId}:1`,
      icon_custom_emoji_id: '5368324170671202286',
    });

    // Simulate Telegram 400 CUSTOM_EMOJI_INVALID on 1st editMessageText for cat:<id>:1
    const beforeFallbackIdx = apiCalls.length;
    simulateEmoji400Once = true;
    await sendWebhook(makeCallbackUpdate(userATgId, `cat:${rootCatId}:1`));
    const editCalls = apiCalls
      .slice(beforeFallbackIdx)
      .filter((c) => c.method === 'editMessageText');
    expect(editCalls).toHaveLength(2);
    expect(String(editCalls[0]!.payload.text)).toContain('<tg-emoji');
    const firstAttemptBtns = flattenKeyboardButtons(
      editCalls[0]!.payload.reply_markup as InlineKeyboardMarkup,
    );
    expect(firstAttemptBtns.find((b) => b.callback_data === `prod:${cheapProdId}`)).toEqual({
      text: 'Quick <Key> Vault',
      callback_data: `prod:${cheapProdId}`,
      icon_custom_emoji_id: '5368324170671202999',
    });
    expect(firstAttemptBtns.find((b) => b.callback_data === `cat:${subCatId}:1`)).toEqual({
      text: 'Sub Arcade',
      callback_data: `cat:${subCatId}:1`,
      icon_custom_emoji_id: undefined,
    });

    expect(String(editCalls[1]!.payload.text)).not.toContain('<tg-emoji');
    expect(String(editCalls[1]!.payload.text)).toContain('🎮');
    expect(String(editCalls[1]!.payload.text)).not.toContain('Hidden Product');
    const retryBtns = flattenKeyboardButtons(
      editCalls[1]!.payload.reply_markup as InlineKeyboardMarkup,
    );
    expect(retryBtns.find((b) => b.callback_data === `prod:${cheapProdId}`)).toEqual({
      text: '💎 Quick <Key> Vault',
      callback_data: `prod:${cheapProdId}`,
      icon_custom_emoji_id: undefined,
    });

    // Page 2 of category works
    await sendWebhook(makeCallbackUpdate(userATgId, `cat:${rootCatId}:2`));
    last = getLastMessageCall()!;
    expect(flattenCallbackData(last.payload.reply_markup as InlineKeyboardMarkup)).toContain(
      `cat:${rootCatId}:1`,
    );

    // Subcategory works
    await sendWebhook(makeCallbackUpdate(userATgId, `cat:${subCatId}:1`));
    last = getLastMessageCall()!;
    expect(String(last.payload.text)).toContain('Sub Arcade');

    // Product -> Package -> Qty clamping (available stock = 4, maxQuantity = 10 -> clamped to 4)
    await sendWebhook(makeCallbackUpdate(userATgId, `prod:${cheapProdId}`));
    last = getLastMessageCall()!;
    expect(String(last.payload.text)).toContain('Quick &lt;Key&gt; Vault');
    expect(String(last.payload.text)).toContain('<tg-emoji emoji-id="5368324170671202999">💎</tg-emoji>');
    const prodBtns = flattenKeyboardButtons(last.payload.reply_markup as InlineKeyboardMarkup);
    expect(prodBtns.find((b) => b.callback_data === `pkg:${cheapPkgId}`)).toEqual({
      text: 'Starter Key — 1.50 USDT (4)',
      callback_data: `pkg:${cheapPkgId}`,
      icon_custom_emoji_id: '5368324170671202888',
    });

    // Also verify HTTP 400 fallback on product detail package button
    const beforeProdFallbackIdx = apiCalls.length;
    simulateEmoji400Once = true;
    await sendWebhook(makeCallbackUpdate(userATgId, `prod:${cheapProdId}`));
    const prodEditCalls = apiCalls
      .slice(beforeProdFallbackIdx)
      .filter((c) => c.method === 'editMessageText');
    expect(prodEditCalls).toHaveLength(2);
    const prodRetryBtns = flattenKeyboardButtons(
      prodEditCalls[1]!.payload.reply_markup as InlineKeyboardMarkup,
    );
    expect(prodRetryBtns.find((b) => b.callback_data === `pkg:${cheapPkgId}`)).toEqual({
      text: '🗝️ Starter Key — 1.50 USDT (4)',
      callback_data: `pkg:${cheapPkgId}`,
      icon_custom_emoji_id: undefined,
    });

    await sendWebhook(makeCallbackUpdate(userATgId, `pkg:${cheapPkgId}`));
    last = getLastMessageCall()!;
    const pkgCallbacks = flattenCallbackData(last.payload.reply_markup as InlineKeyboardMarkup);
    expect(pkgCallbacks).toContain(`qty:${cheapPkgId}:4`);
    expect(pkgCallbacks).not.toContain(`qty:${cheapPkgId}:5`);

    // Direct qty:<id>:99 clamps to 4 (requires 6.0000 USDT -> User A has 0.0000 -> shortfall 6.0000)
    await sendWebhook(makeCallbackUpdate(userATgId, `qty:${cheapPkgId}:99`));
    last = getLastMessageCall()!;
    expect(String(last.payload.text)).toContain('6.0000 USDT');

    // Manual fulfillment follows the same one-unit package selection and wallet shortfall flow.
    await sendWebhook(makeCallbackUpdate(userATgId, `prod:${manualProdId}`));
    await sendWebhook(makeCallbackUpdate(userATgId, `pkg:${manualPkgId}`));
    last = getLastMessageCall()!;
    expect(String(last.payload.text)).toContain('Manual VIP Pass');
    expect(String(last.payload.text)).toContain('Select quantity:');
    expect(flattenCallbackData(last.payload.reply_markup as InlineKeyboardMarkup)).toContain(`qty:${manualPkgId}:1`);

    await sendWebhook(makeCallbackUpdate(userATgId, `qty:${manualPkgId}:1`));
    last = getLastMessageCall()!;
    expect(String(last.payload.text)).toContain('5.0000 USDT');
  });

  it('enforces wallet-first shortfall guard without creating any Order', async () => {
    const userB = (await usersService.findByTelegramId(String(userBTgId)))!;
    await walletService.adminAdjust(
      {
        userId: userB.id,
        direction: 'CREDIT',
        amount: '2.0000',
        note: 'Initial partial credit',
        idempotencyKey: 'bot-e2e-credit-2',
      },
      { staffId: seedStaffId, staffEmail: 'bot-mgr@dsdukan.local' },
    );

    const beforeOrders = await orderModel.countDocuments({ userId: new Types.ObjectId(userB.id) });
    await sendWebhook(makeCallbackUpdate(userBTgId, `qty:${inputPkgId}:1`));
    const last = getLastMessageCall()!;
    expect(String(last.payload.text)).toContain('8.0000 USDT');

    const markup = last.payload.reply_markup as InlineKeyboardMarkup;
    expect(flattenKeyboardTexts(markup)).toContain('Top Up Wallet');
    expect(flattenCallbackData(markup)).toContain('topup:home');

    const afterOrders = await orderModel.countDocuments({ userId: new Types.ObjectId(userB.id) });
    expect(afterOrders).toBe(beforeOrders);

    await sendWebhook(makeCallbackUpdate(userBTgId, 'topup:home'));
    const topupText = String(getLastMessageCall()!.payload.text);
    expect(topupText).toContain('Top Up Wallet');
    expect(topupText).not.toContain('coming soon');
    expect(topupText).not.toContain('Phase 4');
  });

  it('blocks confirmation checkout when maintenanceMode is true or user is RESTRICTED without deducting balance or claiming stock', async () => {
    const userB = (await usersService.findByTelegramId(String(userBTgId)))!;
    const staffActor = { staffId: seedStaffId, staffEmail: 'bot-mgr@dsdukan.local' };

    await walletService.adminAdjust(
      {
        userId: userB.id,
        direction: 'CREDIT',
        amount: '50.0000',
        note: 'Test checkout balance',
        idempotencyKey: 'bot-e2e-credit-50',
      },
      staffActor,
    );

    // Enter confirm step for cheapPkg (1.5000, no inputSchema)
    await sendWebhook(makeCallbackUpdate(userBTgId, `qty:${cheapPkgId}:1`));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Confirm Order');

    // Enable maintenance mode before confirmation
    await settingsService.updateSettings(
      { maintenanceMode: true, maintenanceMessage: 'Scheduled upgrade' },
      staffActor,
    );
    await sendWebhook(makeCallbackUpdate(userBTgId, 'buy:confirm'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Scheduled upgrade');
    expect(await orderModel.countDocuments({ userId: new Types.ObjectId(userB.id) })).toBe(0);
    expect((await usersService.findById(userB.id)).walletBalance).toBe('52.0000');

    // Disable maintenance mode, restrict User B before confirmation
    await settingsService.updateSettings({ maintenanceMode: false }, staffActor);
    await usersService.updateStatus(
      userB.id,
      { status: UserStatus.RESTRICTED, restrictionReason: 'Manual compliance hold' },
      staffActor,
    );

    await sendWebhook(makeCallbackUpdate(userBTgId, 'buy:confirm'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Manual compliance hold');
    expect(await orderModel.countDocuments({ userId: new Types.ObjectId(userB.id) })).toBe(0);
    expect((await usersService.findById(userB.id)).walletBalance).toBe('52.0000');

    // Restore User B to ACTIVE and cancel stale flow cleanly
    await usersService.updateStatus(userB.id, { status: UserStatus.ACTIVE }, staffActor);
    await sendWebhook(makeCallbackUpdate(userBTgId, 'buy:cancel'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Checkout cancelled');
  });

  it('runs dynamic inputSchema Redis FSM, masks isSensitive fields, delivers 2x AUTO_STOCK, and renders My Orders, Wallet, and Referral 1% commission', async () => {
    // Browse inputProd -> inputPkg -> select 2x Gold Bundle (10.0000 x 2 = 20.0000)
    await sendWebhook(makeCallbackUpdate(userBTgId, `prod:${inputProdId}`));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Pro Top-Up Voucher');
    await sendWebhook(makeCallbackUpdate(userBTgId, `pkg:${inputPkgId}`));
    const flowStartIdx = apiCalls.length;
    await sendWebhook(makeCallbackUpdate(userBTgId, `qty:${inputPkgId}:2`, 7000));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Player UID');

    // Verify Redis session key and 1-hour TTL
    const rawSession = await redis.get(`tg:sess:customer:${userBTgId}`);
    expect(rawSession).not.toBeNull();
    const ttl = await redis.ttl(`tg:sess:customer:${userBTgId}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(3600);

    // Invalid regex for player_uid -> deletes previous card (7000) & re-prompts
    await sendWebhook(makeTextUpdate(userBTgId, 'abc'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Player UID');

    // Valid player_uid -> deletes previous card & advances to Secret PIN
    await sendWebhook(makeTextUpdate(userBTgId, '12345678'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Secret PIN');

    // Invalid regex for secret_pin -> deletes previous card & re-prompts
    await sendWebhook(makeTextUpdate(userBTgId, 'bad!'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('Secret PIN');

    // Valid sensitive secret_pin -> deletes previous card & shows confirmation screen with masked ••••••
    await sendWebhook(makeTextUpdate(userBTgId, 'SEC998'));
    const confirmCall = getLastMessageCall()!;
    const confirmText = String(confirmCall.payload.text);
    expect(confirmText).toContain('Confirm Order');
    expect(confirmText).toContain('20.0000 USDT');
    expect(confirmText).toContain('12345678');
    expect(confirmText).toContain('••••••');
    expect(confirmText).not.toContain('SEC998');

    // Every middle text step deleted the prior bot prompt card so only 1 card remains
    const middleDeletes = apiCalls
      .slice(flowStartIdx)
      .filter((c) => c.method === 'deleteMessage');
    expect(middleDeletes).toHaveLength(4);
    expect(middleDeletes[0]!.payload.message_id).toBe(7000);

    // Confirm 2x AUTO_STOCK checkout -> edits the confirmation card directly into Order Delivered
    const beforeConfirmIdx = apiCalls.length;
    await sendWebhook(makeCallbackUpdate(userBTgId, 'buy:confirm', 7050));
    const confirmStepMsgs = apiCalls
      .slice(beforeConfirmIdx)
      .filter((c) => c.method === 'sendMessage' || c.method === 'editMessageText');
    expect(confirmStepMsgs).toHaveLength(1);
    expect(confirmStepMsgs[0]!.method).toBe('editMessageText');
    const receiptText = String(confirmStepMsgs[0]!.payload.text);
    expect(receiptText).toContain('Order Delivered');
    expect(receiptText).toContain('GOLD-CODE-1');
    expect(receiptText).toContain('GOLD-CODE-2');

    // Persisted customerMessageId on the Order matches the single edited card & omits Send Screenshot for non-PUBG products
    const createdOrderDoc = await orderModel
      .findOne({ status: OrderStatus.COMPLETED })
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    expect(createdOrderDoc?.customerMessageId).toBe(7050);
    const receiptCallbacks = flattenCallbackData(
      confirmStepMsgs[0]!.payload.reply_markup as InlineKeyboardMarkup,
    );
    expect(receiptCallbacks).not.toContain(`ord:invoice:${createdOrderDoc!._id.toString()}`);

    // Direct ord:invoice callback for non-PUBG product does NOT send a photo
    const beforeNonPubgInvoiceIdx = apiCalls.length;
    await sendWebhook(
      makeCallbackUpdate(userBTgId, `ord:invoice:${createdOrderDoc!._id.toString()}`, 7050),
    );
    expect(apiCalls.slice(beforeNonPubgInvoiceIdx).find((c) => c.method === 'sendPhoto')).toBeUndefined();

    // Repeat buy:confirm double-tap does NOT double-charge
    const userBAfterOrder = (await usersService.findByTelegramId(String(userBTgId)))!;
    expect(userBAfterOrder.walletBalance).toBe('32.0000');

    await sendWebhook(makeCallbackUpdate(userBTgId, 'buy:confirm'));
    expect((await usersService.findByTelegramId(String(userBTgId)))!.walletBalance).toBe('32.0000');
    expect(
      await orderModel.countDocuments({
        userId: new Types.ObjectId(userBAfterOrder.id),
        status: OrderStatus.COMPLETED,
      }),
    ).toBe(1);

    // My Orders view + Order Detail view
    await sendWebhook(makeCallbackUpdate(userBTgId, 'orders:1'));
    const ordersListCall = getLastMessageCall()!;
    expect(String(ordersListCall.payload.text)).toContain('My Orders');
    const ordData = flattenCallbackData(
      ordersListCall.payload.reply_markup as InlineKeyboardMarkup,
    ).find((d) => d.startsWith('ord:'));
    expect(ordData).toBeDefined();

    await sendWebhook(makeCallbackUpdate(userBTgId, ordData!));
    const ordDetailText = String(getLastMessageCall()!.payload.text);
    expect(ordDetailText).toContain('GOLD-CODE-1');
    expect(ordDetailText).toContain('GOLD-CODE-2');

    // Wallet Home + Ledger
    await sendWebhook(makeCallbackUpdate(userBTgId, 'wallet:home'));
    expect(String(getLastMessageCall()!.payload.text)).toContain('32.0000 USDT');

    await sendWebhook(makeCallbackUpdate(userBTgId, 'wallet:ledger:1'));
    const ledgerText = String(getLastMessageCall()!.payload.text);
    expect(ledgerText).toContain(WalletTxType.PURCHASE_DEBIT);
    expect(ledgerText).toContain('20.0000');

    // User A's Referral Rewards Program shows Tier 1 (1% of $3.00 profit = 0.0300 USDT) and 5-tier table
    await sendWebhook(makeCallbackUpdate(userATgId, 'ref:home'));
    const refText = String(getLastMessageCall()!.payload.text);
    expect(refText).toContain('DS DUKAN – Referral Rewards Program');
    expect(refText).toContain('0.0300 USDT');
    expect(refText).toContain('Tier 1 – Starter');
    expect(refText).toContain('Tier 5 – Platinum');
    expect(refText).toContain('Successful Referrals:</b> 1');

    // Eligible PUBG product (pubg-cn-web) DOES expose Send Screenshot and sends PNG photo
    const staffActor = { staffId: seedStaffId, staffEmail: 'bot-seed@dsdukan.local' };
    const pubgCnProd = await productsService.create(
      {
        categoryId: rootCatId,
        name: 'PUBG CN Web / Razer',
        slug: 'pubg-cn-web',
        fallbackEmoji: '•',
        description: '',
        productType: ProductType.MANUAL_DIRECT,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        referralCommissionEnabled: false,
        autoRefundOnApiReject: true,
        inputSchema: [],
        isActive: true,
        sortOrder: 50,
      },
      staffActor,
    );
    const pubgCnPkg = await packagesService.create(
      {
        productId: pubgCnProd.id,
        name: '60 UC CN Web',
        fallbackEmoji: '•',
        price: '1.0000',
        costPrice: '0.8000',
        minQuantity: 1,
        maxQuantity: 1,
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    await stockService.bulkUpload(
      { packageId: pubgCnPkg.id, items: ['PUBG-CN-ITEM-1'] },
      staffActor,
    );
    await sendWebhook(makeCallbackUpdate(userBTgId, `qty:${pubgCnPkg.id}:1`));
    const beforePubgConfirmIdx = apiCalls.length;
    await sendWebhook(makeCallbackUpdate(userBTgId, 'buy:confirm', 7060));
    const pubgReceiptMsg = apiCalls
      .slice(beforePubgConfirmIdx)
      .find((c) => c.method === 'sendMessage' || c.method === 'editMessageText')!;
    const pubgOrderDoc = await orderModel
      .findOne({ productId: new Types.ObjectId(pubgCnProd.id), status: OrderStatus.COMPLETED })
      .lean()
      .exec();
    expect(pubgOrderDoc).not.toBeNull();
    expect(
      flattenCallbackData(pubgReceiptMsg.payload.reply_markup as InlineKeyboardMarkup),
    ).toContain(`ord:invoice:${pubgOrderDoc!._id.toString()}`);

    const beforeInvoiceIdx = apiCalls.length;
    await sendWebhook(
      makeCallbackUpdate(userBTgId, `ord:invoice:${pubgOrderDoc!._id.toString()}`, 7060),
    );
    const photoCall = apiCalls
      .slice(beforeInvoiceIdx)
      .find((c) => c.method === 'sendPhoto');
    expect(photoCall).toBeDefined();
    expect(String(photoCall!.payload.caption)).toContain('ORDER DETAILS');
  });

  it('initializes gracefully with bot=null when CUSTOMER_BOT_TOKEN is missing and RedisSessionStorage preserves 1h EX TTL', async () => {
    const storage = new RedisSessionStorage<{ step: string }>(redis as never);
    await storage.write('probe-1', { step: 'IDLE' });
    expect(await storage.read('probe-1')).toEqual({ step: 'IDLE' });
    const ttl = await redis.ttl('tg:sess:customer:probe-1');
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(3600);
    await storage.delete('probe-1');
    expect(await storage.read('probe-1')).toBeUndefined();

    const emptyTokenConfig = {
      get: (key: string, defaultVal?: string) => (key === 'CUSTOMER_BOT_TOKEN' ? '' : defaultVal),
    } as unknown as ConfigService;

    const disabledService = new CustomerBotService(
      emptyTokenConfig,
      redis as never,
      usersService,
      walletService,
      categoriesService,
      productsService,
      packagesService,
      {} as never,
      settingsService,
    );
    await disabledService.onModuleInit();
    expect(disabledService.getBot()).toBeNull();
    await disabledService.onModuleDestroy();
  });

  it('obeys BOT_MODE=webhook and BOT_MODE=polling in non-test environments without blocking startup', async () => {
    const initSpy = vi.spyOn(Bot.prototype, 'init').mockResolvedValue(undefined);
    const setWebhookSpy = vi.spyOn(Api.prototype, 'setWebhook').mockResolvedValue(true);
    const startSpy = vi.spyOn(Bot.prototype, 'start').mockResolvedValue(undefined);
    const isRunningSpy = vi.spyOn(Bot.prototype, 'isRunning').mockReturnValue(true);
    const stopSpy = vi.spyOn(Bot.prototype, 'stop').mockResolvedValue(undefined);

    try {
      const webhookConfig = {
        get: (key: string, defaultVal?: string) => {
          const map: Record<string, string> = {
            NODE_ENV: 'production',
            CUSTOMER_BOT_TOKEN: BOT_TOKEN,
            BOT_MODE: 'webhook',
            CUSTOMER_BOT_WEBHOOK_URL: 'https://bot.example.com/webhooks/telegram/customer',
            CUSTOMER_BOT_WEBHOOK_SECRET: WEBHOOK_SECRET,
          };
          return map[key] ?? defaultVal;
        },
      } as unknown as ConfigService;

      const webhookService = new CustomerBotService(
        webhookConfig,
        redis as never,
        usersService,
        walletService,
        categoriesService,
        productsService,
        packagesService,
        {} as never,
        settingsService,
      );
      await webhookService.onModuleInit();
      expect(initSpy).toHaveBeenCalledTimes(1);
      expect(setWebhookSpy).toHaveBeenCalledWith(
        'https://bot.example.com/webhooks/telegram/customer',
        { secret_token: WEBHOOK_SECRET },
      );
      expect(startSpy).not.toHaveBeenCalled();

      const pollingConfig = {
        get: (key: string, defaultVal?: string) => {
          const map: Record<string, string> = {
            NODE_ENV: 'production',
            CUSTOMER_BOT_TOKEN: BOT_TOKEN,
            BOT_MODE: 'polling',
          };
          return map[key] ?? defaultVal;
        },
      } as unknown as ConfigService;

      const pollingService = new CustomerBotService(
        pollingConfig,
        redis as never,
        usersService,
        walletService,
        categoriesService,
        productsService,
        packagesService,
        {} as never,
        settingsService,
      );
      await pollingService.onModuleInit();
      expect(startSpy).toHaveBeenCalledTimes(1);
      await pollingService.onModuleDestroy();
      expect(stopSpy).toHaveBeenCalledTimes(1);
      expect(isRunningSpy).toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('shows individual rules confirmation screens (Back / Okay) for iTunes, Xbox, and PSN Loaded Accounts before displaying variants', async () => {
    const staffActor = { staffId: seedStaffId, staffEmail: 'bot-seed@dsdukan.local' };

    const loadedRoot = await categoriesService.create(
      { name: 'Loaded Accounts', slug: 'loaded-accounts', fallbackEmoji: '•', sortOrder: 10, isActive: true },
      staffActor,
    );
    const itunesCat = await categoriesService.create(
      {
        parentId: loadedRoot.id,
        name: 'iTunes Loaded Account',
        slug: 'loaded-account-itunes',
        fallbackEmoji: '•',
        sortOrder: 1,
        isActive: true,
      },
      staffActor,
    );
    const xboxCat = await categoriesService.create(
      {
        parentId: loadedRoot.id,
        name: 'Xbox Loaded Account',
        slug: 'loaded-account-xbox',
        fallbackEmoji: '•',
        sortOrder: 2,
        isActive: true,
      },
      staffActor,
    );
    const psnCat = await categoriesService.create(
      {
        parentId: loadedRoot.id,
        name: 'PSN Loaded Account',
        slug: 'loaded-account-psn',
        fallbackEmoji: '•',
        sortOrder: 3,
        isActive: true,
      },
      staffActor,
    );

    const itunesProd = await productsService.create(
      {
        categoryId: itunesCat.id,
        name: '9+ USA iTunes Account',
        slug: 'itunes-loaded-account',
        description: '',
        fallbackEmoji: '•',
        productType: ProductType.LOADED_ACCOUNT,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: true,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );

    // 1. Tap iTunes Loaded Account -> Rules screen opens with Back (to Loaded Accounts) and Okay (catok)
    await sendWebhook(makeCallbackUpdate(userATgId, `cat:${itunesCat.id}:1`));
    const itunesRulesMsg = getLastMessageCall()!;
    expect(String(itunesRulesMsg.payload.text)).toContain('12 hours');
    expect(String(itunesRulesMsg.payload.text)).toContain('Do NOT remove 2FA');
    const itunesRulesBtns = flattenKeyboardButtons(
      itunesRulesMsg.payload.reply_markup as InlineKeyboardMarkup,
    );
    expect(itunesRulesBtns).toEqual([
      { text: 'Back', callback_data: `cat:${loadedRoot.id}:1`, icon_custom_emoji_id: UI_EMOJI_IDS['⬅️'] },
      { text: 'Okay', callback_data: `catok:${itunesCat.id}:1`, icon_custom_emoji_id: UI_EMOJI_IDS['✅'] },
    ]);

    // 2. Tap Okay -> iTunes variants list opens -> Tap variant -> shows 12h warranty Loaded Account header + View Rules button
    await sendWebhook(makeCallbackUpdate(userATgId, `catok:${itunesCat.id}:1`));
    const itunesVariantsMsg = getLastMessageCall()!;
    const variantCallbacks = flattenCallbackData(
      itunesVariantsMsg.payload.reply_markup as InlineKeyboardMarkup,
    );
    expect(variantCallbacks).toContain(`prod:${itunesProd.id}`);

    await sendWebhook(makeCallbackUpdate(userATgId, `prod:${itunesProd.id}`));
    const itunesProdMsg = getLastMessageCall()!;
    expect(stripTgEmojiTags(String(itunesProdMsg.payload.text))).toContain('9+ USA 🇺🇸 ITUNES LOADED ACCOUNT');
    expect(String(itunesProdMsg.payload.text)).toContain(`${tgEmoji('🇺🇸')} ITUNES LOADED ACCOUNT`);
    expect(String(itunesProdMsg.payload.text)).toContain('<b>REGION :</b> USA');
    expect(String(itunesProdMsg.payload.text)).toContain('<b>12 Hours Warranty After Sale</b>');
    expect(String(itunesProdMsg.payload.text)).toContain(
      'Please review all rules carefully before purchasing any Loaded Account.',
    );
    expect(
      flattenKeyboardTexts(itunesProdMsg.payload.reply_markup as InlineKeyboardMarkup),
    ).toContain('View Rules');

    // Verify Xbox (48h) and PSN (72h) Loaded Account product headers
    const xboxProd = await productsService.create(
      {
        categoryId: xboxCat.id,
        name: 'Xbox USA Account',
        slug: 'xbox-loaded-account',
        description: '',
        fallbackEmoji: '•',
        productType: ProductType.LOADED_ACCOUNT,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: true,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    await sendWebhook(makeCallbackUpdate(userATgId, `prod:${xboxProd.id}`));
    expect(String(getLastMessageCall()!.payload.text)).toContain('<b>48 Hours Warranty After Sale</b>');

    const psnProd = await productsService.create(
      {
        categoryId: psnCat.id,
        name: 'PSN Account (UK)',
        slug: 'psn-loaded-account-uk',
        description: '',
        fallbackEmoji: '•',
        productType: ProductType.LOADED_ACCOUNT,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: true,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    await sendWebhook(makeCallbackUpdate(userATgId, `prod:${psnProd.id}`));
    const psnProdText = stripTgEmojiTags(String(getLastMessageCall()!.payload.text));
    expect(psnProdText).toContain('PSN UK 🇬🇧 LOADED ACCOUNT');
    expect(psnProdText).toContain('<b>REGION :</b> UK');
    expect(psnProdText).toContain('<b>72 Hours Warranty After Sale</b>');

    // 3. Tap Xbox Loaded Account -> 48-HOUR WARRANTY rules screen opens
    await sendWebhook(makeCallbackUpdate(userATgId, `cat:${xboxCat.id}:1`));
    const xboxRulesMsg = getLastMessageCall()!;
    expect(String(xboxRulesMsg.payload.text)).toContain('48-HOUR WARRANTY');
    expect(
      flattenCallbackData(xboxRulesMsg.payload.reply_markup as InlineKeyboardMarkup),
    ).toEqual([`cat:${loadedRoot.id}:1`, `catok:${xboxCat.id}:1`]);

    // 4. Tap PSN Loaded Account -> 72-HOUR WARRANTY rules screen opens
    await sendWebhook(makeCallbackUpdate(userATgId, `cat:${psnCat.id}:1`));
    const psnRulesMsg = getLastMessageCall()!;
    expect(String(psnRulesMsg.payload.text)).toContain('72-HOUR WARRANTY');
    expect(
      flattenCallbackData(psnRulesMsg.payload.reply_markup as InlineKeyboardMarkup),
    ).toEqual([`cat:${loadedRoot.id}:1`, `catok:${psnCat.id}:1`]);

    // 5. Gift Card products render standardized Region / Valid / Note card format
    const gcCat = await categoriesService.create(
      { name: 'iTunes / Apple Gift Card', slug: 'gift-card-itunes', fallbackEmoji: '•', sortOrder: 11, isActive: true },
      staffActor,
    );
    const gcProd = await productsService.create(
      {
        categoryId: gcCat.id,
        name: 'iTunes Gift Card (USA)',
        slug: 'apple-gift-card',
        description: 'Sold Out',
        fallbackEmoji: '•',
        productType: ProductType.GIFT_CARD,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: true,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    await sendWebhook(makeCallbackUpdate(userATgId, `prod:${gcProd.id}`));
    const gcMsg = stripTgEmojiTags(String(getLastMessageCall()!.payload.text));
    expect(gcMsg).toContain('<b>ITUNES GIFT CARD 🎁</b>');
    expect(gcMsg).toContain('<b>Region :</b> USA');
    expect(gcMsg).toContain('<b>Valid :</b> 1 Year Stockable Redeem Code');
    expect(gcMsg).toContain('<b>Note :</b> All code 1 year Stockable 100% Safe and Warranty');

    // 6. Voucher Products subcategory & product render standardized Validity / Note format
    const voucherRoot = await categoriesService.create(
      { name: 'Voucher Products', slug: 'voucher-products', fallbackEmoji: '•', sortOrder: 12, isActive: true },
      staffActor,
    );
    const voucherPubgCat = await categoriesService.create(
      {
        parentId: voucherRoot.id,
        name: 'PUBG Mobile',
        slug: 'voucher-pubg-mobile',
        fallbackEmoji: '•',
        sortOrder: 1,
        isActive: true,
      },
      staffActor,
    );
    const voucherPubgProd = await productsService.create(
      {
        categoryId: voucherPubgCat.id,
        name: 'PUBG Mobile Voucher',
        slug: 'pubg-game-keys',
        description: '',
        fallbackEmoji: '•',
        productType: ProductType.DIGITAL_STOCK,
        fulfillmentMode: FulfillmentMode.AUTO_STOCK,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: true,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );

    await sendWebhook(makeCallbackUpdate(userATgId, `cat:${voucherPubgCat.id}:1`));
    const voucherCatMsg = stripTgEmojiTags(String(getLastMessageCall()!.payload.text));
    expect(voucherCatMsg).toContain('🌍 <b>GLOBAL PUBG MOBILE</b>');
    expect(voucherCatMsg).toContain('✅ <b>Validity:</b> 1-Year Stockable Redeem Code');
    expect(voucherCatMsg).toContain('📌 <b>Note:</b> All codes are guaranteed to be stockable for 1 year.');

    await sendWebhook(makeCallbackUpdate(userATgId, `prod:${voucherPubgProd.id}`));
    const voucherProdMsg = stripTgEmojiTags(String(getLastMessageCall()!.payload.text));
    expect(voucherProdMsg).toContain('🌍 <b>GLOBAL PUBG MOBILE</b>');
    expect(voucherProdMsg).toContain('✅ <b>Validity:</b> 1-Year Stockable Redeem Code');

    // 7. Game Top-Up products render standardized Delivery Time / Warranty / Delay Note format
    const gameTopUpRoot = await categoriesService.create(
      { name: 'Game Top-Up', slug: 'game-top-up', fallbackEmoji: '•', sortOrder: 13, isActive: true },
      staffActor,
    );
    const pubgTopUpCat = await categoriesService.create(
      {
        parentId: gameTopUpRoot.id,
        name: 'PUBG Mobile Top-Up',
        slug: 'pubg-mobile-top-up',
        fallbackEmoji: '•',
        sortOrder: 1,
        isActive: true,
      },
      staffActor,
    );
    const pubgCnTopUpProd = await productsService.create(
      {
        categoryId: pubgTopUpCat.id,
        name: 'PUBG CN Web / Razer',
        slug: 'pubg-cn-web-display-test',
        description: '',
        fallbackEmoji: '•',
        productType: ProductType.MANUAL_DIRECT,
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: false,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    await sendWebhook(makeCallbackUpdate(userATgId, `prod:${pubgCnTopUpProd.id}`));
    const gameTopUpMsg = stripTgEmojiTags(String(getLastMessageCall()!.payload.text));
    expect(gameTopUpMsg).toContain('🎮 <b>PUBG CN WEB / RAZER</b>');
    expect(gameTopUpMsg).toContain('⏱ <b>Delivery Time:</b> 5–20 Minutes');
    expect(gameTopUpMsg).toContain('✅ <b>100% Legit Products with Warranty.</b>');
    expect(gameTopUpMsg).toContain('Delivery may occasionally be delayed');

    // 8. Supercell Login Top-Up products render standardized Processing Time / Method / OTP Note format
    const supercellCat = await categoriesService.create(
      {
        name: 'Supercell Login Top-Up',
        slug: 'supercell-login-top-up',
        fallbackEmoji: '•',
        sortOrder: 14,
        isActive: true,
      },
      staffActor,
    );
    const cocProd = await productsService.create(
      {
        categoryId: supercellCat.id,
        name: 'Clash of Clans',
        slug: 'clash-of-clans',
        description: '',
        fallbackEmoji: '•',
        productType: ProductType.MANUAL_DIRECT,
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: false,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    await sendWebhook(makeCallbackUpdate(userATgId, `prod:${cocProd.id}`));
    const scMsg = stripTgEmojiTags(String(getLastMessageCall()!.payload.text));
    expect(scMsg).toContain('🎮 <b>CLASH OF CLANS TOP-UP</b>');
    expect(scMsg).toContain('⏱ <b>Processing Time:</b> 5 Minutes – 2 Hours');
    expect(scMsg).toContain('📱 <b>Method:</b> Google / iOS');
    expect(scMsg).toContain('✅ <b>100% Safe &amp; Guaranteed Service.</b>');
    expect(scMsg).toContain('Generate the OTP yourself and send it to us without logging in.');

    // 9. Login Top-Up PUBG Mobile QR & eFootball render their individual formatted notices
    const loginPubgCat = await categoriesService.create(
      { name: 'PUBG Mobile Login', slug: 'login-pubg-mobile', fallbackEmoji: '•', sortOrder: 15, isActive: true },
      staffActor,
    );
    const loginPubgProd = await productsService.create(
      {
        categoryId: loginPubgCat.id,
        name: 'PUBG Mobile Login QR (Huawei)',
        slug: 'pubg-mobile-login-qr-huawei',
        description: '',
        fallbackEmoji: '•',
        productType: ProductType.MANUAL_DIRECT,
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: false,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    await sendWebhook(makeCallbackUpdate(userATgId, `prod:${loginPubgProd.id}`));
    const pubgQrMsg = stripTgEmojiTags(String(getLastMessageCall()!.payload.text));
    expect(pubgQrMsg).toContain('🎮 <b>PUBG MOBILE – QR LOGIN</b>');
    expect(pubgQrMsg).toContain('🔐 <b>Login Method:</b> QR Code');
    expect(pubgQrMsg).toContain('Scan the QR code within 3 minutes.');

    const loginEfCat = await categoriesService.create(
      { name: 'eFootball', slug: 'login-efootball', fallbackEmoji: '•', sortOrder: 16, isActive: true },
      staffActor,
    );
    const loginEfProd = await productsService.create(
      {
        categoryId: loginEfCat.id,
        name: 'eFootball Coin (iOS)',
        slug: 'efootball-coin-ios',
        description: '',
        fallbackEmoji: '•',
        productType: ProductType.MANUAL_DIRECT,
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: false,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    await sendWebhook(makeCallbackUpdate(userATgId, `prod:${loginEfProd.id}`));
    const efMsg = stripTgEmojiTags(String(getLastMessageCall()!.payload.text));
    expect(efMsg).toContain('⚽ <b>eFOOTBALL LOGIN (iOS)</b>');
    expect(efMsg).toContain('📱 <b>Method:</b> iOS');
    expect(efMsg).toContain('Provide the correct KONAMI ID email and password.');

    // 10. Login Top-Up Yalla Ludo renders formatted delivery time / safe service / delay notice
    const loginYallaCat = await categoriesService.create(
      { name: 'Yalla Ludo Login', slug: 'login-yalla-ludo', fallbackEmoji: '•', sortOrder: 17, isActive: true },
      staffActor,
    );
    const loginYallaProd = await productsService.create(
      {
        categoryId: loginYallaCat.id,
        name: 'Yalla Ludo Login (Google)',
        slug: 'yalla-ludo-mail-login',
        description: 'Coming Soon',
        fallbackEmoji: '•',
        productType: ProductType.MANUAL_DIRECT,
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: false,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    await sendWebhook(makeCallbackUpdate(userATgId, `prod:${loginYallaProd.id}`));
    const yallaMsg = stripTgEmojiTags(String(getLastMessageCall()!.payload.text));
    expect(yallaMsg).toContain('🎮 <b>YALLA LUDO – GOOGLE LOGIN</b>');
    expect(yallaMsg).toContain('⏳ <b>Delivery Time:</b> 5–20 Minutes');
    expect(yallaMsg).toContain('🛡 <b>100% Safe &amp; Guaranteed Service</b>');
    expect(yallaMsg).toContain('stock availability or staff-related issues.');

    // 11. Email + Password login categories show rules confirmation screen (Back / Okay) before variants
    await sendWebhook(makeCallbackUpdate(userATgId, `cat:${loginYallaCat.id}:1`));
    const yallaRulesMsg = getLastMessageCall()!;
    expect(String(yallaRulesMsg.payload.text)).toContain('IMPORTANT RULES &amp; INSTRUCTIONS:');
    expect(String(yallaRulesMsg.payload.text)).toContain('Must provide the correct Email &amp; Password.');
    expect(String(yallaRulesMsg.payload.text)).toContain('ACCOUNT SECURITY NOTICE:');
    expect(
      flattenCallbackData(yallaRulesMsg.payload.reply_markup as InlineKeyboardMarkup),
    ).toEqual(['cat:root', `catok:${loginYallaCat.id}:1`]);

    await sendWebhook(makeCallbackUpdate(userATgId, `catok:${loginYallaCat.id}:1`));
    expect(
      flattenCallbackData(getLastMessageCall()!.payload.reply_markup as InlineKeyboardMarkup),
    ).toContain(`prod:${loginYallaProd.id}`);

    // eFootball does NOT trigger the Yalla Ludo rules gate
    await sendWebhook(makeCallbackUpdate(userATgId, `cat:${loginEfCat.id}:1`));
    expect(
      flattenCallbackData(getLastMessageCall()!.payload.reply_markup as InlineKeyboardMarkup),
    ).toContain(`prod:${loginEfProd.id}`);

    // 12. Login Top-Up TikTok Coins renders formatted processing time & important note
    const loginTikTokCat = await categoriesService.create(
      { name: 'TikTok Coins', slug: 'login-tiktok-coins', fallbackEmoji: '•', sortOrder: 18, isActive: true },
      staffActor,
    );
    const loginTikTokProd = await productsService.create(
      {
        categoryId: loginTikTokCat.id,
        name: 'TikTok Coins Login (Visa Card)',
        slug: 'tiktok-coins-login-visa',
        description: '',
        fallbackEmoji: '•',
        productType: ProductType.MANUAL_DIRECT,
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        referralCommissionEnabled: true,
        autoRefundOnApiReject: false,
        inputSchema: [],
        isActive: true,
        sortOrder: 1,
      },
      staffActor,
    );
    await sendWebhook(makeCallbackUpdate(userATgId, `prod:${loginTikTokProd.id}`));
    const tikTokMsg = stripTgEmojiTags(String(getLastMessageCall()!.payload.text));
    expect(tikTokMsg).toContain('🎵 <b>TIKTOK COINS – LOGIN</b>');
    expect(tikTokMsg).toContain('⏳ <b>Processing Time:</b> 5–15 Minutes (Maximum).');
    expect(tikTokMsg).toContain('📌 <b>IMPORTANT NOTE:</b>');
    expect(tikTokMsg).toContain('Double-check your login credentials before submitting your order.');
  });
});
