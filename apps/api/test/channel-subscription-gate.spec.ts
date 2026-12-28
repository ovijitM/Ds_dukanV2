import { UserStatus } from '@dsdukan/shared';
import { Bot, session } from 'grammy';
import type { BotFullInfo, Update } from 'grammy/types';
import { describe, expect, it, vi } from 'vitest';
import {
  createInitialCustomerSession,
  CustomerBotContext,
} from '../src/modules/bots/customer-bot/customer-bot.context';
import { registerCustomerBotHandlers } from '../src/modules/bots/customer-bot/customer-bot.handlers';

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

interface ApiCall {
  method: string;
  payload: Record<string, unknown>;
}

function createHarness(initialStatus: 'left' | 'member') {
  let memberStatus: 'left' | 'member' = initialStatus;
  const calls: ApiCall[] = [];
  let nextMsgId = 100;

  const user = {
    id: '65f000000000000000000001',
    telegramId: '555111',
    username: 'newbuyer',
    firstName: 'New',
    lastName: 'Buyer',
    walletBalance: '0.0000',
    referralCode: 'NEWCODE1',
    referredBy: '65f000000000000000000099',
    referralStats: {
      totalReferred: 0,
      qualifiedReferred: 0,
      totalEarned: '0.0000',
      pendingEarned: '0.0000',
    },
    status: UserStatus.ACTIVE,
    isVip: false,
    restrictionReason: null,
    lastActiveAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const registerOrLoad = vi.fn(async () => ({ user, referralApplied: true }));
  const findByTelegramId = vi.fn(async () => user);

  const bot = new Bot<CustomerBotContext>('123456:TEST_TOKEN', { botInfo: TEST_BOT_INFO });
  bot.api.config.use(async (_prev, method, payload) => {
    const record = (payload ?? {}) as Record<string, unknown>;
    calls.push({ method, payload: record });
    if (method === 'getChatMember') {
      return {
        ok: true,
        result: {
          status: memberStatus,
          user: { id: 555111, is_bot: false, first_name: 'New' },
        },
      } as never;
    }
    if (method === 'sendMessage') {
      nextMsgId += 1;
      return {
        ok: true,
        result: {
          message_id: nextMsgId,
          chat: { id: 555111, type: 'private' },
          date: Math.floor(Date.now() / 1000),
          text: String(record.text ?? ''),
        },
      } as never;
    }
    return { ok: true, result: true } as never;
  });

  bot.use(
    session({
      initial: createInitialCustomerSession,
      getSessionKey: (ctx) => String(ctx.from?.id ?? '0'),
    }),
  );

  registerCustomerBotHandlers(bot, {
    usersService: { registerOrLoad, findByTelegramId } as never,
    walletService: {} as never,
    categoriesService: { findAll: vi.fn(async () => []) } as never,
    productsService: { findAll: vi.fn(async () => []) } as never,
    packagesService: {} as never,
    ordersService: {} as never,
    settingsService: {} as never,
    paymentsService: {} as never,
    requiredChannel: {
      enabled: true,
      chatId: '@dsdukantopup',
      url: 'https://t.me/dsdukantopup',
      label: '@dsdukantopup',
    },
  });

  return {
    bot,
    calls,
    registerOrLoad,
    setMemberStatus: (status: 'left' | 'member') => {
      memberStatus = status;
    },
  };
}

function textUpdate(updateId: number, text: string): Update {
  return {
    update_id: updateId,
    message: {
      message_id: updateId,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 555111, type: 'private', first_name: 'New' },
      from: { id: 555111, is_bot: false, first_name: 'New', username: 'newbuyer' },
      text,
      entities: text.startsWith('/')
        ? [{ type: 'bot_command', offset: 0, length: text.split(' ')[0]!.length }]
        : undefined,
    },
  };
}

function callbackUpdate(updateId: number, data: string, messageId = 101): Update {
  return {
    update_id: updateId,
    callback_query: {
      id: `cb-${updateId}`,
      from: { id: 555111, is_bot: false, first_name: 'New', username: 'newbuyer' },
      chat_instance: 'ci-1',
      data,
      message: {
        message_id: messageId,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 555111, type: 'private', first_name: 'New' },
        text: 'gate',
      },
    },
  };
}

describe('Customer Bot Required Channel Subscription Gate (@dsdukantopup)', () => {
  it('blocks unsubscribed users on /start & other actions, preserves referral code, and unlocks after joining', async () => {
    const harness = createHarness('left');

    // 1. New user sends /start ref_FRIEND1 while NOT subscribed
    await harness.bot.handleUpdate(textUpdate(1, '/start ref_FRIEND1'));

    expect(harness.registerOrLoad).toHaveBeenCalledWith(
      expect.objectContaining({ telegramId: '555111' }),
      'FRIEND1',
    );
    const startSend = harness.calls.find((c) => c.method === 'sendMessage');
    expect(startSend).toBeDefined();
    expect(String(startSend?.payload.text)).toContain('Join Our Official Channel First');
    expect(String(startSend?.payload.text)).toContain('https://t.me/dsdukantopup');
    const inlineRows = (
      startSend?.payload.reply_markup as { inline_keyboard: Array<Array<{ url?: string; callback_data?: string }>> }
    ).inline_keyboard;
    expect(inlineRows[0]?.[0]?.url).toBe('https://t.me/dsdukantopup');
    expect(inlineRows[1]?.[0]?.callback_data).toBe('channel:verify');
    // Must NOT show Welcome / Home yet
    expect(
      harness.calls.some(
        (c) => c.method === 'sendMessage' && String(c.payload.text).includes('Welcome to DS Dukan Pro'),
      ),
    ).toBe(false);

    // 2. Trying to bypass with Discover Products or /menu while still unsubscribed is blocked
    harness.calls.length = 0;
    await harness.bot.handleUpdate(textUpdate(2, 'Discover Products'));
    expect(
      harness.calls.some(
        (c) => c.method === 'sendMessage' && String(c.payload.text).includes('Join Our Official Channel First'),
      ),
    ).toBe(true);

    // 3. Tapping "I've Joined" before actually joining shows alert and keeps gate active
    harness.calls.length = 0;
    await harness.bot.handleUpdate(callbackUpdate(3, 'channel:verify', 101));
    const deniedAlert = harness.calls.find((c) => c.method === 'answerCallbackQuery');
    expect(deniedAlert?.payload.show_alert).toBe(true);
    expect(String(deniedAlert?.payload.text)).toContain('@dsdukantopup');

    // 4. User joins @dsdukantopup and taps "I've Joined" -> unlocks Quick Menu + Home Screen with referral applied
    harness.setMemberStatus('member');
    harness.calls.length = 0;
    await harness.bot.handleUpdate(callbackUpdate(4, 'channel:verify', 101));

    const welcomeMsg = harness.calls.find(
      (c) => c.method === 'sendMessage' && String(c.payload.text).includes('Welcome to DS Dukan Pro'),
    );
    expect(welcomeMsg).toBeDefined();
    expect(String(welcomeMsg?.payload.text)).toContain('Referral code linked to your account.');
  });
});
