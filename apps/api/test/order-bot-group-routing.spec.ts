import { OrderStatus } from '@dsdukan/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  callOfDutyLoginGroup,
  DEFAULT_GROUP_ROUTING_RULES,
  efootballTopUpGroup,
  genshinImpactGroup,
  magicChessGoGoGroup,
  matchGroupRoutingRule,
  mobileLegendsGroup,
  pubgCnWebGroup,
  pubgMobileLoginQrGroup,
  supercellLoginTopUpGroup,
  telegramItemsGroup,
  tiktokCoinLoginGroup,
  yallaLudoLoginGroup,
} from '../src/modules/bots/order-bots/groups';
import type { OrderDocument } from '../src/modules/orders/schemas/order.schema';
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

  it('gives every one of the 21 groups its own individual card, buttons, failure reasons, and workflow hooks', () => {
    const fakeOrder = {
      id: '507f1f77bcf86cd799439011',
      orderCode: 'ORD-TEST0001',
      quantity: 1,
      status: OrderStatus.IN_PROGRESS_MANUAL,
      claimedByActorLabel: '@ovijit',
      qrStatus: 'NONE',
      awaitingCustomerInfo: false,
      customerInfoPromptType: null,
      customerInputsPlain: {
        player_id: '5123456789',
        user_id: '5123456789',
        zone_id: '2091',
        uid: '800123456',
        server: 'Asia',
        telegram_username: 'buyer_handle',
        game_name_or_uid: 'ProPlayer99',
      },
    } as unknown as OrderDocument;

    const baseCtx = {
      groupName: 'Group',
      productName: 'Sample Product',
      productSlug: 'sample-product',
      packageName: '325 UC',
      gameLabel: 'GAME',
      customerLabel: '@buyer',
      regionLabel: 'MYANMAR',
      customerReplies: ['654321'],
    };

    // Every single one of the 21 modules implements its own card, keyboard, and failure reason
    for (const rule of DEFAULT_GROUP_ROUTING_RULES) {
      const card = rule.renderCard(fakeOrder, baseCtx);
      expect(card).toContain('ORD-TEST0001');
      expect(card).toContain('<b>Status:</b>');
      const kbJson = JSON.stringify(rule.buildActiveKeyboard(fakeOrder).inline_keyboard);
      if (rule.replyOnlyActions) {
        expect(kbJson).toBe('[[]]');
      } else {
        expect(kbJson).toContain('COMPLETED');
        expect(kbJson).toContain('OTHER REASON');
      }
      expect(rule.resolveFailureReason('wrong_input').length).toBeGreaterThan(5);
      expect(rule.resolveFailureReason('error').length).toBeGreaterThan(5);
    }

    // 1. Direct UID groups have NO OTP, NO QR, NO Credentials DM buttons
    for (const uidRule of [
      pubgCnWebGroup,
      magicChessGoGoGroup,
      mobileLegendsGroup,
      genshinImpactGroup,
      telegramItemsGroup,
    ]) {
      const kbJson = JSON.stringify(uidRule.buildActiveKeyboard(fakeOrder).inline_keyboard);
      expect(kbJson).not.toContain('OTP');
      expect(kbJson).not.toContain('QR');
      expect(kbJson).not.toContain('mord:otp_');
    }
    expect(JSON.stringify(magicChessGoGoGroup.buildActiveKeyboard(fakeOrder).inline_keyboard)).toContain(
      'WRONG UID / ZONE',
    );
    expect(JSON.stringify(genshinImpactGroup.buildActiveKeyboard(fakeOrder).inline_keyboard)).toContain(
      'WRONG UID / SERVER',
    );
    expect(JSON.stringify(telegramItemsGroup.buildActiveKeyboard(fakeOrder).inline_keyboard)).toContain(
      'WRONG USERNAME',
    );
    expect(telegramItemsGroup.renderCard(fakeOrder, baseCtx)).toContain('@buyer_handle');

    // 2. PUBG Mobile Login QR has Send QR Code + SCAN FAILED, and NO OTP
    const qrKb = JSON.stringify(pubgMobileLoginQrGroup.buildActiveKeyboard(fakeOrder).inline_keyboard);
    expect(qrKb).toContain('Send QR Code');
    expect(qrKb).toContain('SCAN FAILED');
    expect(qrKb).not.toContain('OTP');
    expect(pubgMobileLoginQrGroup.renderCard(fakeOrder, baseCtx)).toContain('Game Name / UID : <code>ProPlayer99</code>');

    // 3. eFootball has Request Konami OTP -> switches to OTP Expired / Resend OTP once requested
    const efKb1 = JSON.stringify(efootballTopUpGroup.buildActiveKeyboard(fakeOrder).inline_keyboard);
    expect(efKb1).toContain('Request Konami OTP');
    expect(efKb1).toContain('mord:otp_direct:');
    const efWaiting = { ...fakeOrder, awaitingCustomerInfo: true } as unknown as OrderDocument;
    const efKb2 = JSON.stringify(efootballTopUpGroup.buildActiveKeyboard(efWaiting).inline_keyboard);
    expect(efKb2).toContain('OTP Expired / Resend OTP');
    expect(efKb2).toContain('mord:otp_resend:');
    expect(
      efootballTopUpGroup.renderCredentialsDm!('ORD-EF1', {
        konami_mail: 'player@konami.test',
        konami_password: 'secret',
      }),
    ).toContain('Konami Mail');

    // 4. Supercell Login has Supercell Mail + OTP DM, Request New OTP, PRICE HIGHER
    const scKb = JSON.stringify(supercellLoginTopUpGroup.buildActiveKeyboard(fakeOrder).inline_keyboard);
    expect(scKb).toContain('Request New OTP');
    expect(scKb).toContain('PRICE HIGHER');
    expect(scKb).toContain('WRONG EMAIL / OTP');
    const scDm = supercellLoginTopUpGroup.renderCredentialsDm!('ORD-SC1', {
      supercell_email: 'clash@test.com',
      supercell_otp: '123456',
    });
    expect(scDm).toContain('Supercell Mail');
    expect(scDm).toContain('OTP Code');

    // 5. Call of Duty & Yalla Ludo have private DM credentials and NO OTP button
    for (const loginRule of [callOfDutyLoginGroup, yallaLudoLoginGroup]) {
      const kbJson = JSON.stringify(loginRule.buildActiveKeyboard(fakeOrder).inline_keyboard);
      expect(kbJson).toContain('WRONG LOGIN / PASSWORD');
      expect(kbJson).not.toContain('OTP');
    }
    expect(
      callOfDutyLoginGroup.renderCredentialsDm!('ORD-COD1', {
        activision_email: 'cod@test.com',
        activision_password: 'pw',
      }),
    ).toContain('Activision / Game Email');
    expect(
      yallaLudoLoginGroup.renderCredentialsDm!('ORD-YL1', {
        game_email: 'yalla@test.com',
        game_password: 'pw',
      }),
    ).toContain('Game Mail');

    // 6. TikTok Coin Login sends Admin-configured @username to customer on Claim
    const ttNotice = tiktokCoinLoginGroup.buildCustomerClaimNotice!({
      orderCode: 'ORD-TT1',
      productName: 'TikTok Coins Login (Visa Card)',
      packageName: '3500 Coins',
      operatorLabel: '@ovijit',
      tiktokContactUsername: '@tiktok_handler',
    });
    expect(ttNotice).toContain('@tiktok_handler');
    expect(ttNotice).toContain('ORD-TT1');
    expect(
      tiktokCoinLoginGroup.buildCustomerClaimNotice!({
        orderCode: 'ORD-TT1',
        productName: 'TikTok Coins Login (Visa Card)',
        packageName: '3500 Coins',
        operatorLabel: '@ovijit',
        tiktokContactUsername: null,
      }),
    ).toBeNull();
  });
});
