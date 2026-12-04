import { Permission, StaffRole } from '@dsdukan/shared';
import { ConflictException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditService } from '../src/modules/audit/audit.service';
import { AdminAuditLog } from '../src/modules/audit/schemas/admin-audit-log.schema';
import { StaffUser } from '../src/modules/staff/schemas/staff-user.schema';
import { StaffService } from '../src/modules/staff/staff.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

describe('AuditService & StaffService', () => {
  let ctx: TestApiContext;
  let staffService: StaffService;
  let auditService: AuditService;
  let staffModel: Model<StaffUser>;
  let auditModel: Model<AdminAuditLog>;

  beforeAll(async () => {
    ctx = await createTestApiApp();
    staffService = ctx.app.get(StaffService);
    auditService = ctx.app.get(AuditService);
    staffModel = ctx.app.get<Model<StaffUser>>(getModelToken(StaffUser.name));
    auditModel = ctx.app.get<Model<AdminAuditLog>>(getModelToken(AdminAuditLog.name));
    await staffModel.syncIndexes();
    await auditModel.syncIndexes();
  });

  afterAll(async () => {
    if (ctx) {
      await ctx.close();
    }
  });

  const actor = {
    staffId: '000000000000000000000001',
    staffEmail: 'super@dsdukan.local',
    ipAddress: '127.0.0.1',
    userAgent: 'vitest',
  };

  it('hashes passwords with argon2id, converts cap to Decimal128, strips secrets, and writes audit log', async () => {
    const created = await staffService.create(
      {
        email: 'op1@dsdukan.local',
        name: 'Operator One',
        password: 'StrongPassword123!',
        role: StaffRole.OPERATOR,
        telegramUserId: '100001',
        operatorAutoRefundCap: '25.50',
        customPermissions: [],
        isActive: true,
      },
      actor,
    );

    expect(created.email).toBe('op1@dsdukan.local');
    expect(created.operatorAutoRefundCap).toBe('25.5000');
    expect(created.telegramUserId).toBe('100001');
    expect('passwordHash' in created).toBe(false);
    expect('totpSecretEncrypted' in created).toBe(false);

    const rawDoc = await staffModel.findById(created.id).lean();
    expect(rawDoc?.passwordHash).toMatch(/^\$argon2id\$/);
    expect(rawDoc?.operatorAutoRefundCap?.toString()).toBe('25.5000');

    const logs = await auditService.findAll({ module: 'staff', staffEmail: actor.staffEmail });
    expect(logs.total).toBeGreaterThanOrEqual(1);
    const entry = logs.items.find((l) => l.targetId === created.id && l.action === 'STAFF_CREATED');
    expect(entry).toBeDefined();
    expect(JSON.stringify(entry?.afterSnapshot)).not.toContain('StrongPassword123!');
    expect(JSON.stringify(entry?.afterSnapshot)).not.toContain('$argon2id$');
  });

  it('enforces unique email and sparse unique telegramUserId while allowing multiple null telegramUserIds', async () => {
    await expect(
      staffService.create(
        {
          email: 'op1@dsdukan.local',
          name: 'Dup Email',
          password: 'StrongPassword123!',
          role: StaffRole.SUPPORT,
          customPermissions: [],
          isActive: true,
        },
        actor,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      staffService.create(
        {
          email: 'op2@dsdukan.local',
          name: 'Dup TgId',
          password: 'StrongPassword123!',
          role: StaffRole.OPERATOR,
          telegramUserId: '100001',
          customPermissions: [],
          isActive: true,
        },
        actor,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const s1 = await staffService.create(
      {
        email: 'support1@dsdukan.local',
        name: 'Support 1',
        password: 'StrongPassword123!',
        role: StaffRole.SUPPORT,
        telegramUserId: null,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );
    const s2 = await staffService.create(
      {
        email: 'support2@dsdukan.local',
        name: 'Support 2',
        password: 'StrongPassword123!',
        role: StaffRole.SUPPORT,
        telegramUserId: null,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );

    expect(s1.telegramUserId).toBeNull();
    expect(s2.telegramUserId).toBeNull();
  });

  it('records beforeSnapshot and afterSnapshot on update and supports paginated filtering in AuditService', async () => {
    const target = await staffService.create(
      {
        email: 'finance1@dsdukan.local',
        name: 'Finance One',
        password: 'StrongPassword123!',
        role: StaffRole.FINANCE,
        telegramUserId: '200002',
        operatorAutoRefundCap: '10.00',
        customPermissions: [Permission.AUDIT_VIEW],
        isActive: true,
      },
      actor,
    );

    const updated = await staffService.update(
      target.id,
      {
        role: StaffRole.MANAGER,
        operatorAutoRefundCap: '50',
        telegramUserId: null,
      },
      actor,
    );

    expect(updated.role).toBe(StaffRole.MANAGER);
    expect(updated.operatorAutoRefundCap).toBe('50.0000');
    expect(updated.telegramUserId).toBeNull();

    const logs = await auditService.findAll({ module: 'staff', page: 1, limit: 2 });
    expect(logs.limit).toBe(2);
    expect(logs.items.length).toBeLessThanOrEqual(2);

    const updateLog = await auditModel
      .findOne({ module: 'staff', targetId: target.id, action: 'STAFF_UPDATED' })
      .lean();
    expect(updateLog).toBeTruthy();
    expect((updateLog?.beforeSnapshot as Record<string, unknown>)?.role).toBe(StaffRole.FINANCE);
    expect((updateLog?.afterSnapshot as Record<string, unknown>)?.role).toBe(StaffRole.MANAGER);
  });
});
