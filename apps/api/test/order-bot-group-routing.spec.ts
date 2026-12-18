import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GROUP_ROUTING_RULES,
  matchGroupRoutingRule,
} from '../src/modules/bots/order-bots/group-routing-rules';
import { createOrderBotUpdateHandler } from '../src/modules/bots/order-bots/order-bot.handlers';
import type { FulfillmentGroupsService } from '../src/modules/bots/order-bots/fulfillment-groups.service';
import type { OrderBotContext } from '../src/modules/bots/order-bots/order-bot.types';
import { SEED_CATEGORIES, SEED_PRODUCTS } from '../src/modules/catalog/seeds';
import type { ManualFulfillmentService } from '../src/modules/fulfillment/manual-fulfillment.service';

describe('Order Bot 1-Group-1-Bot Routing Rules & Auto-Bind Handlers', () => {
  it('matches all 21 Telegram group titles from screenshots to valid seeded catalog slugs', () => {
    const categorySlugs = new Set(SEED_CATEGORIES.map((c) => c.slug));
    const productSlugs = new Set(SEED_PRODUCTS.map((p) => p.slug));

    const expectedScreenshotGroups: Array<[string, 'product' | 'category', string]> = [
      ['PUBG CN WEB/RAZER', 'product', 'pubg-cn-web'],
      ['PUBG VIA CARD', 'product', 'pubg-card'],
      ['PUBG SUBSCRIPTION', 'product', 'pubg-subscription'],
      ['PUBG WOW TOKEN', 'product', 'pubg-wow-token'],
      ['Free Fire Top-Up', 'category', 'free-fire-top-up'],
      ['Mobile Legends', 'category', 'mobile-legends'],
      ['Delta Force', 'category', 'delta-force'],
      ['Arena Breakout', 'category', 'arena-breakout'],
      ['Arena Breakout INFINITE', 'category', 'arena-breakout-infinite'],
      ['Honer of Kings', 'category', 'honor-of-kings'],
      ['Telegram ITEAMS', 'category', 'telegram-items'],
      ['8 Ball Pool', 'category', '8-ball-pool'],
      ['Genshin Impact', 'category', 'genshin-impact'],
      ['Magin Chess : GO GO', 'category', 'magic-chess-go-go'],
      ['Whiteout Survival', 'category', 'whiteout-survival'],
      ['Supercell Login Top-Up', 'category', 'supercell-login-top-up'],
      ['PUBG MOBILE LOGIN QR', 'category', 'login-pubg-mobile'],
      ['EFOOTBALL TOP-UP', 'category', 'login-efootball'],
      ['Yalla Ludu Login', 'category', 'login-yalla-ludo'],
      ['CALL OF DUTY LOGIN', 'category', 'login-call-of-duty'],
      ['TIKTOK COIN LOGIN', 'category', 'login-tiktok-coins'],
    ];

    expect(DEFAULT_GROUP_ROUTING_RULES.length).toBe(21);

    for (const [title, expectedKind, expectedSlug] of expectedScreenshotGroups) {
      const matched = matchGroupRoutingRule(title);
      expect(matched, `rule for "${title}"`).not.toBeNull();
      expect(matched!.targetKind).toBe(expectedKind);
      expect(matched!.targetSlug).toBe(expectedSlug);
      if (expectedKind === 'product') {
        expect(productSlugs.has(expectedSlug), `seeded product ${expectedSlug}`).toBe(true);
      } else {
        expect(categorySlugs.has(expectedSlug), `seeded category ${expectedSlug}`).toBe(true);
      }
    }
  });

  it('auto-binds on my_chat_member join/promotion and handles /bind & /chatid commands', async () => {
    const bindTelegramGroup = vi.fn().mockResolvedValue({
      ok: true,
      html: '<b>Fulfillment Group Connected</b>',
    });
    const describeTelegramGroup = vi.fn().mockResolvedValue({
      ok: true,
      html: '<b>Fulfillment Group Status</b>',
    });

    const manual = {} as ManualFulfillmentService;
    const fulfillmentGroups = {
      bindTelegramGroup,
      describeTelegramGroup,
    } as unknown as FulfillmentGroupsService;

    const handler = createOrderBotUpdateHandler(manual, fulfillmentGroups);
    const next = vi.fn().mockResolvedValue(undefined);

    // 1. my_chat_member when bot is added as administrator to Mobile Legends group
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    await handler(
      {
        orderBotId: 'bot-mlbb-1',
        myChatMember: {
          chat: { id: -1001234567890, type: 'supergroup', title: 'Mobile Legends' },
          from: { id: 999001 },
          old_chat_member: { status: 'left' },
          new_chat_member: { status: 'administrator' },
        },
        api: { sendMessage },
      } as unknown as OrderBotContext,
      next,
    );
    expect(bindTelegramGroup).toHaveBeenCalledWith({
      orderBotId: 'bot-mlbb-1',
      telegramChatId: '-1001234567890',
      messageThreadId: null,
      chatTitle: 'Mobile Legends',
      actorTelegramId: '999001',
      trigger: 'auto',
    });
    expect(sendMessage).toHaveBeenCalledWith(-1001234567890, '<b>Fulfillment Group Connected</b>', {
      parse_mode: 'HTML',
    });

    // 2. /bind@OrderBot pubg-cn-web inside a forum topic
    const reply = vi.fn().mockResolvedValue(undefined);
    await handler(
      {
        orderBotId: 'bot-pubg-cn',
        chat: { id: -100999888777, type: 'supergroup', title: 'PUBG CN WEB/RAZER' },
        from: { id: 999001 },
        message: {
          text: '/bind@PubgCnOrderBot pubg-cn-web',
          is_topic_message: true,
          message_thread_id: 42,
        },
        reply,
      } as unknown as OrderBotContext,
      next,
    );
    expect(bindTelegramGroup).toHaveBeenLastCalledWith({
      orderBotId: 'bot-pubg-cn',
      telegramChatId: '-100999888777',
      messageThreadId: 42,
      chatTitle: 'PUBG CN WEB/RAZER',
      actorTelegramId: '999001',
      explicitSlug: 'pubg-cn-web',
      trigger: 'command',
    });
    expect(reply).toHaveBeenCalledWith('<b>Fulfillment Group Connected</b>', {
      parse_mode: 'HTML',
      message_thread_id: 42,
    });

    // 3. /chatid status check
    await handler(
      {
        orderBotId: 'bot-pubg-cn',
        chat: { id: -100999888777, type: 'supergroup', title: 'PUBG CN WEB/RAZER' },
        from: { id: 999001 },
        message: { text: '/chatid' },
        reply,
      } as unknown as OrderBotContext,
      next,
    );
    expect(describeTelegramGroup).toHaveBeenCalledWith({
      orderBotId: 'bot-pubg-cn',
      telegramChatId: '-100999888777',
      messageThreadId: null,
      chatTitle: 'PUBG CN WEB/RAZER',
      actorTelegramId: '999001',
    });
  });
});
