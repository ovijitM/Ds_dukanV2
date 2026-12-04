import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, FilterQuery, Model } from 'mongoose';
import { AdminAuditLog, AdminAuditLogDocument } from './schemas/admin-audit-log.schema';

export interface AuditActorMeta {
  staffId: string;
  staffEmail: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface RecordAuditInput extends AuditActorMeta {
  action: string;
  module: string;
  targetId?: string;
  beforeSnapshot?: unknown;
  afterSnapshot?: unknown;
}

export interface AuditQuery {
  module?: string;
  staffEmail?: string;
  from?: Date;
  to?: Date;
  page?: number;
  limit?: number;
}

export interface AuditLogItem {
  id: string;
  staffId: string;
  staffEmail: string;
  action: string;
  module: string;
  targetId?: string;
  beforeSnapshot?: unknown;
  afterSnapshot?: unknown;
  ipAddress?: string;
  userAgent?: string;
  createdAt: Date;
}

export interface AuditPageResult {
  items: AuditLogItem[];
  total: number;
  page: number;
  limit: number;
}

@Injectable()
export class AuditService {
  constructor(
    @InjectModel(AdminAuditLog.name)
    private readonly auditModel: Model<AdminAuditLogDocument>,
  ) {}

  /** Appends an immutable audit log entry, optionally participating in a MongoDB session. */
  async record(input: RecordAuditInput, session?: ClientSession): Promise<void> {
    await this.auditModel.create(
      [
        {
          staffId: input.staffId,
          staffEmail: input.staffEmail,
          action: input.action,
          module: input.module,
          targetId: input.targetId,
          beforeSnapshot: input.beforeSnapshot,
          afterSnapshot: input.afterSnapshot,
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
          createdAt: new Date(),
        },
      ],
      session ? { session } : {},
    );
  }

  /** Queries immutable audit log entries with module, staffEmail, date range, and pagination. */
  async findAll(query: AuditQuery): Promise<AuditPageResult> {
    const page = Math.max(1, Math.trunc(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.trunc(query.limit ?? 25)));

    const filter: FilterQuery<AdminAuditLogDocument> = {};
    if (query.module?.trim()) {
      filter.module = query.module.trim();
    }
    if (query.staffEmail?.trim()) {
      filter.staffEmail = query.staffEmail.trim().toLowerCase();
    }
    if (query.from || query.to) {
      filter.createdAt = {};
      if (query.from) filter.createdAt.$gte = query.from;
      if (query.to) filter.createdAt.$lte = query.to;
    }

    const [docs, total] = await Promise.all([
      this.auditModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.auditModel.countDocuments(filter),
    ]);

    return {
      items: docs.map((doc) => ({
        id: doc._id.toString(),
        staffId: doc.staffId,
        staffEmail: doc.staffEmail,
        action: doc.action,
        module: doc.module,
        targetId: doc.targetId,
        beforeSnapshot: doc.beforeSnapshot,
        afterSnapshot: doc.afterSnapshot,
        ipAddress: doc.ipAddress,
        userAgent: doc.userAgent,
        createdAt: doc.createdAt,
      })),
      total,
      page,
      limit,
    };
  }
}
