import { StaffRole } from '@dsdukan/shared';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { toDecimal128 } from '../src/common/db/decimal128.util';
import { BootstrapService } from '../src/modules/settings/bootstrap.service';
import { SystemSettings } from '../src/modules/settings/schemas/system-settings.schema';
import { SettingsService } from '../src/modules/settings/settings.service';
import { StaffUser } from '../src/modules/staff/schemas/staff-user.schema';
import { StaffService } from '../src/modules/staff/staff.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;

function getCookieHeader(res: InjectResponse): string {
  return res.cookies
    .filter((c) => Boolean(c.value))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

describe('SystemSettings & BootstrapService (e2e)', () => {
  let ctx: TestApiContext;
  let bootstrapService: BootstrapService;
  let settingsService: SettingsService;
  let staffService: StaffService;
  let staffModel: Model<StaffUser>;
  let settingsModel: Model<SystemSettings>;
  let auditModel: Model<AdminAuditLog>;

  beforeAll(async () => {
    ctx = await createTestApiApp({
      env: {
        INITIAL_ADMIN_EMAIL: 'root@dsdukan.local',
        INITIAL_ADMIN_PASSWORD: 'RootPassword123!',
      },
    });
    bootstrapService = ctx.app.get(BootstrapService);
    settingsService = ctx.app.get(SettingsService);
    staffService = ctx.app.get(StaffService);
    staffModel = ctx.app.get<Model<StaffUser>>(getModelToken(StaffUser.name));
    settingsModel = ctx.app.get<Model<SystemSettings>>(getModelToken(SystemSettings.name));
    auditModel = ctx.app.get<Model<AdminAuditLog>>(getModelToken(AdminAuditLog.name));
  });

  afterAll(async () => {
    if (ctx) {
      await ctx.close();
    }
  });

  it('bootstraps initial SUPER_ADMIN and singleton system_settings idempotently on empty DB', async () => {
    await bootstrapService.bootstrapIfEmpty();

    expect(await staffModel.countDocuments()).toBe(1);
    const admin = await staffModel.findOne({ email: 'root@dsdukan.local' }).lean();
    expect(admin?.role).toBe(StaffRole.SUPER_ADMIN);

    expect(await settingsModel.countDocuments({ key: 'global' })).toBe(1);
    const settings = await settingsModel.findOne({ key: 'global' }).lean();
    expect(settings?.minDepositUsdt?.toString()).toBe('1.0000');
    expect(settings?.binanceNoteGraceMinutes).toBe(120);
    expect(settings?.depositLookbackHours).toBe(24);
    expect(settings?.manualSlaMinutes).toBe(20);
    expect(settings?.customerOtpReminderMinutes).toBe(10);
    expect(settings?.customerOtpTimeoutMinutes).toBe(30);
    expect(settings?.maxOpenTicketsPerUser).toBe(3);
  });

  it('denies MANAGER access to /api/v1/settings with 403', async () => {
    await staffService.create(
      {
        email: 'manager@dsdukan.local',
        name: 'Manager',
        password: 'ManagerPassword123!',
        role: StaffRole.MANAGER,
        customPermissions: [],
        isActive: true,
      },
      { staffId: 'test', staffEmail: 'test@dsdukan.local' },
    );

    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'manager@dsdukan.local', password: 'ManagerPassword123!' },
    });
    const cookie = getCookieHeader(loginRes);

    const getRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/settings',
      headers: { cookie },
    });
    expect(getRes.statusCode).toBe(403);

    const patchRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/settings',
      headers: { cookie },
      payload: { maintenanceMode: true },
    });
    expect(patchRes.statusCode).toBe(403);
  });

  it('allows SUPER_ADMIN to read and update settings with Decimal128 formatting and audit log', async () => {
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'root@dsdukan.local', password: 'RootPassword123!' },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookie = getCookieHeader(loginRes);

    const patchRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/settings',
      headers: { cookie },
      payload: {
        minDepositUsdt: '2.5',
        maintenanceMode: true,
        bep20ReceivingAddress: '0x1111111111111111111111111111111111111111',
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const updated = patchRes.json();
    expect(updated.minDepositUsdt).toBe('2.5000');
    expect(updated.maintenanceMode).toBe(true);
    expect(updated.bep20ReceivingAddress).toBe('0x1111111111111111111111111111111111111111');

    const audit = await auditModel
      .findOne({ module: 'settings', action: 'SETTINGS_UPDATED' })
      .lean();
    expect(audit).toBeTruthy();
    expect((audit?.beforeSnapshot as Record<string, unknown>)?.minDepositUsdt).toBe('1.0000');
    expect((audit?.afterSnapshot as Record<string, unknown>)?.minDepositUsdt).toBe('2.5000');
  });

  it('bypasses stale in-process cache in getFreshSettings() after direct MongoDB writes', async () => {
    const cachedBefore = await settingsService.getSettings();
    expect(cachedBefore.minDepositUsdt).toBe('2.5000');
    expect(cachedBefore.bep20ReceivingAddress).toBe('0x1111111111111111111111111111111111111111');

    await settingsModel
      .updateOne(
        { key: 'global' },
        {
          $set: {
            minDepositUsdt: toDecimal128('7.2500'),
            bep20ReceivingAddress: '0x2222222222222222222222222222222222222222',
          },
        },
      )
      .exec();

    // Cached read still reflects previous snapshot until refreshed
    expect((await settingsService.getSettings()).minDepositUsdt).toBe('2.5000');

    const fresh = await settingsService.getFreshSettings();
    expect(fresh.minDepositUsdt).toBe('7.2500');
    expect(fresh.bep20ReceivingAddress).toBe('0x2222222222222222222222222222222222222222');
    expect((await settingsService.getSettings()).minDepositUsdt).toBe('7.2500');
  });

  it('returns card-wise integration statuses on GET /api/v1/settings and GET /api/v1/settings/integrations', async () => {
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'root@dsdukan.local', password: 'RootPassword123!' },
    });
    const cookie = getCookieHeader(loginRes);

    const getRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/settings',
      headers: { cookie },
    });
    expect(getRes.statusCode).toBe(200);
    const body = getRes.json();
    expect(Array.isArray(body.integrations?.items)).toBe(true);
    const ids = (body.integrations.items as Array<{ id: string }>).map((item) => item.id);
    expect(ids).toEqual([
      'mongodb',
      'redis',
      'worker',
      'customer_bot',
      'order_bots',
      'bsc_rpc',
      'binance_pay',
      'bybit_pay',
      'topup_providers',
      'observability',
    ]);
    const mongoCard = (body.integrations.items as Array<{ id: string; status: string }>).find(
      (i) => i.id === 'mongodb',
    );
    expect(mongoCard?.status).toBe('CONNECTED');

    const statusOnlyRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/settings/integrations',
      headers: { cookie },
    });
    expect(statusOnlyRes.statusCode).toBe(200);
    expect(statusOnlyRes.json().items).toHaveLength(10);
  });
});
