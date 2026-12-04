import { Permission, StaffRole } from '@dsdukan/shared';
import { getModelToken } from '@nestjs/mongoose';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Model } from 'mongoose';
import * as OTPAuth from 'otpauth';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { StaffUser } from '../src/modules/staff/schemas/staff-user.schema';
import { StaffService } from '../src/modules/staff/staff.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;

function getCookiesMap(res: InjectResponse): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of res.cookies) {
    if (c.value) {
      out[c.name] = c.value;
    }
  }
  return out;
}

function toCookieHeader(jar: Record<string, string>): string {
  return Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

describe('Auth, TOTP 2FA, Rate Limit & RBAC (e2e)', () => {
  let ctx: TestApiContext;
  let staffService: StaffService;
  let staffModel: Model<StaffUser>;
  let auditModel: Model<AdminAuditLog>;
  let superAdminId: string;
  let supportId: string;

  const actor = {
    staffId: 'seed',
    staffEmail: 'seed@dsdukan.local',
  };

  beforeAll(async () => {
    ctx = await createTestApiApp();
    staffService = ctx.app.get(StaffService);
    staffModel = ctx.app.get<Model<StaffUser>>(getModelToken(StaffUser.name));
    auditModel = ctx.app.get<Model<AdminAuditLog>>(getModelToken(AdminAuditLog.name));
    await staffModel.syncIndexes();

    const superAdmin = await staffService.create(
      {
        email: 'admin@dsdukan.local',
        name: 'Super Admin',
        password: 'AdminPassword123!',
        role: StaffRole.SUPER_ADMIN,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );
    superAdminId = superAdmin.id;

    const support = await staffService.create(
      {
        email: 'support@dsdukan.local',
        name: 'Support Agent',
        password: 'SupportPassword123!',
        role: StaffRole.SUPPORT,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );
    supportId = support.id;
  });

  afterAll(async () => {
    if (ctx) {
      await ctx.close();
    }
  });

  async function loginAs(email: string, password: string) {
    return ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password },
    });
  }

  it('sets httpOnly SameSite=Lax cookies on login and returns profile on GET /api/v1/auth/me', async () => {
    const res = await loginAs('admin@dsdukan.local', 'AdminPassword123!');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.requiresTotp).toBe(false);
    expect(body.staff.id).toBe(superAdminId);
    expect(body.staff.permissions).toContain(Permission.SETTINGS_MANAGE);

    const accessCookie = res.cookies.find((c) => c.name === 'ds_access');
    const refreshCookie = res.cookies.find((c) => c.name === 'ds_refresh');
    expect(accessCookie?.httpOnly).toBe(true);
    expect(accessCookie?.sameSite).toBe('Lax');
    expect(refreshCookie?.httpOnly).toBe(true);
    expect(refreshCookie?.sameSite).toBe('Lax');

    const jar = getCookiesMap(res);
    const meRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: toCookieHeader(jar) },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().staff.email).toBe('admin@dsdukan.local');
  });

  it('rotates refresh token and revokes entire family on replay (Review Focus #4a)', async () => {
    const loginRes = await loginAs('admin@dsdukan.local', 'AdminPassword123!');
    const oldJar = getCookiesMap(loginRes);

    const refreshRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: { cookie: toCookieHeader(oldJar) },
    });
    expect(refreshRes.statusCode).toBe(200);
    const newJar = getCookiesMap(refreshRes);
    expect(newJar.ds_refresh).toBeTruthy();
    expect(newJar.ds_refresh).not.toBe(oldJar.ds_refresh);

    // Replay the old refresh token -> 401 and revokes family
    const replayRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: { cookie: toCookieHeader(oldJar) },
    });
    expect(replayRes.statusCode).toBe(401);

    // Even the newer token from the compromised family is now invalid
    const postCompromiseRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: { cookie: toCookieHeader(newJar) },
    });
    expect(postCompromiseRes.statusCode).toBe(401);
  });

  it('immediately rejects deactivated staff on protected routes and refresh (Review Focus #4b)', async () => {
    const temp = await staffService.create(
      {
        email: 'temp-op@dsdukan.local',
        name: 'Temp Op',
        password: 'TempPassword123!',
        role: StaffRole.OPERATOR,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );

    const loginRes = await loginAs('temp-op@dsdukan.local', 'TempPassword123!');
    expect(loginRes.statusCode).toBe(200);
    const jar = getCookiesMap(loginRes);

    await staffModel.findByIdAndUpdate(temp.id, { $set: { isActive: false } });

    const meRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: toCookieHeader(jar) },
    });
    expect(meRes.statusCode).toBe(401);

    const refreshRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: { cookie: toCookieHeader(jar) },
    });
    expect(refreshRes.statusCode).toBe(401);
  });

  it('enforces RBAC permissions on /staff and /audit-logs', async () => {
    const supportLogin = await loginAs('support@dsdukan.local', 'SupportPassword123!');
    const supportJar = getCookiesMap(supportLogin);

    const staffDenied = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/staff',
      headers: { cookie: toCookieHeader(supportJar) },
    });
    expect(staffDenied.statusCode).toBe(403);

    const auditDenied = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/audit-logs',
      headers: { cookie: toCookieHeader(supportJar) },
    });
    expect(auditDenied.statusCode).toBe(403);

    const adminLogin = await loginAs('admin@dsdukan.local', 'AdminPassword123!');
    const adminJar = getCookiesMap(adminLogin);

    const staffAllowed = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/staff',
      headers: { cookie: toCookieHeader(adminJar) },
    });
    expect(staffAllowed.statusCode).toBe(200);

    const auditAllowed = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/audit-logs',
      headers: { cookie: toCookieHeader(adminJar) },
    });
    expect(auditAllowed.statusCode).toBe(200);
  });

  it('rate limits brute-force logins after 5 failed attempts with 429', async () => {
    const email = 'support@dsdukan.local';
    for (let i = 0; i < 5; i += 1) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { 'x-forwarded-for': '203.0.113.77' },
        payload: { email, password: 'WrongPassword123!' },
      });
      expect(res.statusCode).toBe(401);
    }

    const blocked = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'x-forwarded-for': '203.0.113.77' },
      payload: { email, password: 'SupportPassword123!' },
    });
    expect(blocked.statusCode).toBe(429);
  });

  it('supports TOTP 2FA setup, login verification, and SUPER_ADMIN reset-totp', async () => {
    const supportLogin = await loginAs('support@dsdukan.local', 'SupportPassword123!');
    const supportJar = getCookiesMap(supportLogin);

    const setupRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/totp/setup',
      headers: { cookie: toCookieHeader(supportJar) },
    });
    expect(setupRes.statusCode).toBe(200);
    const { secret, otpauthUrl } = setupRes.json() as { secret: string; otpauthUrl: string };
    expect(secret.length).toBeGreaterThanOrEqual(16);
    expect(otpauthUrl).toContain('otpauth://totp/');

    const totp = new OTPAuth.TOTP({
      issuer: 'DSDukan',
      label: 'support@dsdukan.local',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secret),
    });

    const enableRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/totp/enable',
      headers: { cookie: toCookieHeader(supportJar) },
      payload: { secret, code: totp.generate() },
    });
    expect(enableRes.statusCode).toBe(200);
    expect(enableRes.json().isTotpEnabled).toBe(true);

    // Next login requires TOTP
    const challengeRes = await loginAs('support@dsdukan.local', 'SupportPassword123!');
    expect(challengeRes.statusCode).toBe(200);
    expect(challengeRes.cookies.find((c) => c.name === 'ds_access')).toBeUndefined();
    const { requiresTotp, preAuthToken } = challengeRes.json() as {
      requiresTotp: boolean;
      preAuthToken: string;
    };
    expect(requiresTotp).toBe(true);
    expect(preAuthToken).toBeTruthy();

    const verifyRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/verify-totp',
      payload: { preAuthToken, code: totp.generate() },
    });
    expect(verifyRes.statusCode).toBe(200);
    expect(verifyRes.cookies.find((c) => c.name === 'ds_access')?.httpOnly).toBe(true);

    // SUPER_ADMIN resets TOTP
    const adminLogin = await loginAs('admin@dsdukan.local', 'AdminPassword123!');
    const adminJar = getCookiesMap(adminLogin);
    const resetRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/staff/${supportId}/reset-totp`,
      headers: { cookie: toCookieHeader(adminJar) },
    });
    expect(resetRes.statusCode).toBe(200);
    expect(resetRes.json().isTotpEnabled).toBe(false);

    const auditEntry = await auditModel
      .findOne({ action: 'STAFF_TOTP_RESET', targetId: supportId })
      .lean();
    expect(auditEntry).toBeTruthy();
  });
});
