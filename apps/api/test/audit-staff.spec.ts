import { FulfillmentMode, OrderStatus, Permission, StaffRole } from '@dsdukan/shared';
import { ConflictException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toDecimal128 } from '../src/common/db/decimal128.util';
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

  it('aggregates processed order value and lists processed orders in getStaffDetails', async () => {
    const operator = await staffService.create(
      {
        email: 'op-details@dsdukan.local',
        name: 'CN Operator',
        password: 'StrongPassword123!',
        role: StaffRole.OPERATOR,
        telegramUserId: '9128640678',
        operatorAutoRefundCap: '500.00',
        customPermissions: [],
        isActive: true,
      },
      actor,
    );

    const userId = new Types.ObjectId();
    const productId = new Types.ObjectId();
    const packageId = new Types.ObjectId();
    const now = new Date();

    await staffModel.db.collection('users').insertOne({
      _id: userId,
      telegramId: '555001',
      username: 'buyer_one',
      firstName: 'Buyer',
      lastName: 'One',
    });
    await staffModel.db.collection('products').insertOne({
      _id: productId,
      name: 'PUBG Mobile',
    });
    await staffModel.db.collection('packages').insertOne({
      _id: packageId,
      name: '660 UC',
    });

    await staffModel.db.collection('orders').insertMany([
      {
        orderCode: 'ORD-STAFF-001',
        idempotencyKey: 'staff-ord-1',
        userId,
        productId,
        packageId,
        quantity: 2,
        refundedQuantity: 0,
        unitPrice: toDecimal128('15.0000'),
        totalAmount: toDecimal128('30.0000'),
        refundedAmount: toDecimal128('0.0000'),
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        status: OrderStatus.COMPLETED,
        claimedByStaffId: operator.id,
        claimedByOperatorTelegramId: operator.telegramUserId,
        claimedAt: now,
        statusTimeline: [
          { status: OrderStatus.COMPLETED, actor: `staff:${operator.id}`, note: 'Done', at: now },
        ],
        createdAt: now,
        updatedAt: now,
      },
      {
        orderCode: 'ORD-STAFF-002',
        idempotencyKey: 'staff-ord-2',
        userId,
        productId,
        packageId,
        quantity: 1,
        refundedQuantity: 0,
        unitPrice: toDecimal128('20.0000'),
        totalAmount: toDecimal128('20.0000'),
        refundedAmount: toDecimal128('5.0000'),
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        status: OrderStatus.PARTIALLY_REFUNDED,
        claimedByStaffId: null,
        claimedByOperatorTelegramId: null,
        claimedAt: null,
        statusTimeline: [
          {
            status: OrderStatus.PARTIALLY_REFUNDED,
            actor: `staff:${operator.id}`,
            note: 'Partial refund',
            at: now,
          },
        ],
        createdAt: new Date(now.getTime() - 1000),
        updatedAt: now,
      },
      {
        orderCode: 'ORD-STAFF-003',
        idempotencyKey: 'staff-ord-3',
        userId,
        productId,
        packageId,
        quantity: 1,
        refundedQuantity: 0,
        unitPrice: toDecimal128('12.0000'),
        totalAmount: toDecimal128('12.0000'),
        refundedAmount: toDecimal128('0.0000'),
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        status: OrderStatus.IN_PROGRESS_MANUAL,
        claimedByStaffId: operator.id,
        claimedByOperatorTelegramId: operator.telegramUserId,
        claimedAt: now,
        statusTimeline: [],
        createdAt: new Date(now.getTime() - 2000),
        updatedAt: now,
      },
      {
        // Unrelated order claimed by another staff member
        orderCode: 'ORD-OTHER-999',
        idempotencyKey: 'staff-ord-other',
        userId,
        productId,
        packageId,
        quantity: 1,
        refundedQuantity: 0,
        unitPrice: toDecimal128('99.0000'),
        totalAmount: toDecimal128('99.0000'),
        refundedAmount: toDecimal128('0.0000'),
        fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
        status: OrderStatus.COMPLETED,
        claimedByStaffId: '000000000000000000000099',
        claimedByOperatorTelegramId: '777777777',
        claimedAt: now,
        statusTimeline: [],
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const details = await staffService.getStaffDetails(operator.id);
    expect(details.staff.id).toBe(operator.id);
    expect(details.stats).toEqual({
      totalProcessedOrders: 3,
      completedOrders: 2,
      inProgressOrders: 1,
      refundedOrders: 0,
      rejectedOrders: 0,
      grossProcessedValueUsdt: '50.0000',
      netProcessedValueUsdt: '45.0000',
      refundedValueUsdt: '5.0000',
    });
    expect(details.orders.total).toBe(3);
    expect(details.orders.items.map((o) => o.orderCode)).toEqual([
      'ORD-STAFF-001',
      'ORD-STAFF-002',
      'ORD-STAFF-003',
    ]);
    expect(details.orders.items[0]?.productName).toBe('PUBG Mobile');
    expect(details.orders.items[0]?.packageName).toBe('660 UC');
    expect(details.orders.items[0]?.customerDisplay).toBe('Buyer One');

    const completedOnly = await staffService.getStaffDetails(operator.id, {
      status: OrderStatus.COMPLETED,
    });
    expect(completedOnly.orders.total).toBe(1);
    expect(completedOnly.orders.items[0]?.orderCode).toBe('ORD-STAFF-001');
  });
});
