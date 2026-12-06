import {
  AnnouncementAudience,
  AnnouncementButtonType,
  AnnouncementStatus,
  StaffRole,
  UserStatus,
} from '@dsdukan/shared';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toDecimal128 } from '../src/common/db/decimal128.util';
import { InMemoryAnnouncementQueueTransport } from '../src/modules/announcements/announcements-queue.service';
import { AnnouncementsService } from '../src/modules/announcements/announcements.service';
import {
  ANNOUNCEMENTS_QUEUE_TRANSPORT,
  AnnouncementTelegramApi,
} from '../src/modules/announcements/announcements.types';
import { StaffService } from '../src/modules/staff/staff.service';
import { User } from '../src/modules/users/schemas/user.schema';
import { UsersService } from '../src/modules/users/users.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;
function cookie(res: InjectResponse): string {
  return res.cookies
    .filter((item) => item.value)
    .map((item) => `${item.name}=${item.value}`)
    .join('; ');
}

describe('Announcements Broadcast Module (e2e)', () => {
  let ctx: TestApiContext;
  let managerCookie: string;
  let operatorCookie: string;
  let announcementsService: AnnouncementsService;
  let queueTransport: InMemoryAnnouncementQueueTransport;
  let userModel: Model<User>;

  beforeAll(async () => {
    ctx = await createTestApiApp();
    announcementsService = ctx.app.get(AnnouncementsService);
    queueTransport = ctx.app.get<InMemoryAnnouncementQueueTransport>(
      ANNOUNCEMENTS_QUEUE_TRANSPORT,
    );
    userModel = ctx.app.get<Model<User>>(getModelToken(User.name));

    const staffService = ctx.app.get(StaffService);
    const seedActor = { staffId: '507f1f77bcf86cd799439001', staffEmail: 'seed@dsdukan.local' };
    await staffService.create(
      {
        email: 'ann-mgr@dsdukan.local',
        password: 'Password123!',
        name: 'Ann Manager',
        role: StaffRole.MANAGER,
        telegramUserId: '999000111',
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );
    await staffService.create(
      {
        email: 'ann-op@dsdukan.local',
        password: 'Password123!',
        name: 'Ann Operator',
        role: StaffRole.OPERATOR,
        customPermissions: [],
        isActive: true,
      },
      seedActor,
    );

    const mgrLogin = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'ann-mgr@dsdukan.local', password: 'Password123!' },
    });
    managerCookie = cookie(mgrLogin);

    const opLogin = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'ann-op@dsdukan.local', password: 'Password123!' },
    });
    operatorCookie = cookie(opLogin);

    const usersService = ctx.app.get(UsersService);
    const u1 = await usersService.registerOrLoad({
      telegramId: '100001',
      username: 'active_funded',
      firstName: 'Alice',
    });
    const u2 = await usersService.registerOrLoad({
      telegramId: '100002',
      username: 'active_old',
      firstName: 'Bob',
    });
    const u3 = await usersService.registerOrLoad({
      telegramId: '100003',
      username: 'active_will_block',
      firstName: 'Charlie',
    });
    const u4 = await usersService.registerOrLoad({
      telegramId: '100004',
      username: 'already_blocked',
      firstName: 'Dave',
    });

    await userModel.updateOne(
      { _id: u1.user.id },
      { $set: { walletBalance: toDecimal128('15.5000'), lastActiveAt: new Date() } },
    );
    await userModel.updateOne(
      { _id: u2.user.id },
      { $set: { lastActiveAt: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000) } },
    );
    await userModel.updateOne(
      { _id: u3.user.id },
      { $set: { lastActiveAt: new Date() } },
    );
    await userModel.updateOne(
      { _id: u4.user.id },
      { $set: { status: UserStatus.BLOCKED } },
    );
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('enforces RBAC: OPERATOR gets 403 while MANAGER can estimate audiences', async () => {
    const opRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/announcements',
      headers: { cookie: operatorCookie },
    });
    expect(opRes.statusCode).toBe(403);

    const allActive = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/announcements/estimate',
      headers: { cookie: managerCookie },
      payload: { audience: AnnouncementAudience.ALL_ACTIVE },
    });
    expect(allActive.statusCode).toBe(200);
    expect(allActive.json().estimatedRecipients).toBe(3);

    const last30 = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/announcements/estimate',
      headers: { cookie: managerCookie },
      payload: { audience: AnnouncementAudience.ACTIVE_LAST_30D },
    });
    expect(last30.json().estimatedRecipients).toBe(2);

    const hasBalance = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/announcements/estimate',
      headers: { cookie: managerCookie },
      payload: { audience: AnnouncementAudience.HAS_BALANCE },
    });
    expect(hasBalance.json().estimatedRecipients).toBe(1);

    const custom = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/announcements/estimate',
      headers: { cookie: managerCookie },
      payload: {
        audience: AnnouncementAudience.CUSTOM_TELEGRAM_IDS,
        customTelegramIds: ['100001', '100001', '100004', '777777'],
      },
    });
    // Excludes 100004 (BLOCKED) and deduplicates 100001 -> 2 recipients
    expect(custom.json().estimatedRecipients).toBe(2);
  });

  it('validates photo caption 1024-char limit', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/announcements',
      headers: { cookie: managerCookie },
      payload: {
        title: 'Too long photo caption',
        messageHtml: 'x'.repeat(1050),
        bannerImageUrl: 'https://cdn.example.com/offer.jpg',
        audience: AnnouncementAudience.ALL_ACTIVE,
        buttonType: AnnouncementButtonType.NONE,
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it('creates, enqueues, and processes a banner offer broadcast with sent, blocked (403), and 429 retry tracking', async () => {
    queueTransport.clear();

    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/announcements',
      headers: { cookie: managerCookie },
      payload: {
        title: 'Weekend 10% UC Sale',
        messageHtml: '🎉 <b>Weekend Flash Offer</b> — instant delivery!',
        bannerImageUrl: 'https://cdn.example.com/promo.jpg',
        audience: AnnouncementAudience.ALL_ACTIVE,
        buttonType: AnnouncementButtonType.STORE,
        buttonText: '🛍 Open Store',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();
    expect(created.status).toBe(AnnouncementStatus.QUEUED);
    expect(created.totalRecipients).toBe(3);
    expect(queueTransport.enqueuedIds).toContain(created.id);

    const sentPhotos: Array<{ chatId: string | number; photo: string; caption?: string; cb?: string }> = [];
    let rateLimitedOnce = false;
    const mockApi: AnnouncementTelegramApi = {
      sendMessage: async () => ({ ok: true }),
      sendPhoto: async (chatId, photo, other) => {
        if (String(chatId) === '100003') {
          throw { error_code: 403, description: 'Forbidden: bot was blocked by the user' };
        }
        if (String(chatId) === '100002' && !rateLimitedOnce) {
          rateLimitedOnce = true;
          throw {
            error_code: 429,
            description: 'Too Many Requests: retry after 1',
            parameters: { retry_after: 1 },
          };
        }
        const firstBtn = other?.reply_markup?.inline_keyboard?.[0]?.[0];
        sentPhotos.push({
          chatId,
          photo,
          caption: other?.caption,
          cb: firstBtn && 'callback_data' in firstBtn ? firstBtn.callback_data : undefined,
        });
        return { ok: true };
      },
    };

    const result = await announcementsService.processBroadcast(created.id, mockApi, { paceMs: 0 });
    expect(result).not.toBeNull();
    expect(result!.status).toBe(AnnouncementStatus.COMPLETED);
    expect(result!.sentCount).toBe(2);
    expect(result!.blockedCount).toBe(1);
    expect(result!.failedCount).toBe(0);
    expect(sentPhotos).toHaveLength(2);
    expect(sentPhotos[0].photo).toBe('https://cdn.example.com/promo.jpg');
    expect(sentPhotos[0].cb).toBe('cat:root');

    const listRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/announcements',
      headers: { cookie: managerCookie },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().items[0].sentCount).toBe(2);
  });

  it('cancels a queued broadcast and skips delivery when worker picks it up', async () => {
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/announcements',
      headers: { cookie: managerCookie },
      payload: {
        title: 'Maintenance Notice',
        messageHtml: 'Scheduled update in 10 minutes.',
        audience: AnnouncementAudience.ALL_ACTIVE,
        buttonType: AnnouncementButtonType.NONE,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();

    const cancelRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/announcements/${created.id}/cancel`,
      headers: { cookie: managerCookie },
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json().status).toBe(AnnouncementStatus.CANCELLED);

    let sendCount = 0;
    const mockApi: AnnouncementTelegramApi = {
      sendMessage: async () => {
        sendCount += 1;
        return { ok: true };
      },
      sendPhoto: async () => {
        sendCount += 1;
        return { ok: true };
      },
    };

    const processed = await announcementsService.processBroadcast(created.id, mockApi, { paceMs: 0 });
    expect(processed).toBeNull();
    expect(sendCount).toBe(0);
  });
});
