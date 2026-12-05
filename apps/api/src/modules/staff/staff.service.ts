import { CreateStaffDto, StaffRole, UpdateStaffDto } from '@dsdukan/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import * as argon2 from 'argon2';
import { Model, Types } from 'mongoose';
import { fromDecimal128, toDecimal128 } from '../../common/db/decimal128.util';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { StaffUser, StaffUserDocument } from './schemas/staff-user.schema';

export interface PublicStaff {
  id: string;
  email: string;
  name: string;
  role: StaffRole;
  telegramUserId: string | null;
  operatorAutoRefundCap: string | null;
  customPermissions: string[];
  isTotpEnabled: boolean;
  isActive: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: number }).code === 11000
  );
}

@Injectable()
export class StaffService {
  constructor(
    @InjectModel(StaffUser.name)
    private readonly staffModel: Model<StaffUserDocument>,
    private readonly auditService: AuditService,
  ) {}

  /** Converts a StaffUser Mongoose document into a secret-free DTO safe for responses and audit snapshots. */
  toPublicStaff(doc: StaffUserDocument): PublicStaff {
    return {
      id: doc._id.toString(),
      email: doc.email,
      name: doc.name,
      role: doc.role,
      telegramUserId: doc.telegramUserId ?? null,
      operatorAutoRefundCap:
        doc.operatorAutoRefundCap === null || doc.operatorAutoRefundCap === undefined
          ? null
          : fromDecimal128(doc.operatorAutoRefundCap),
      customPermissions: [...(doc.customPermissions ?? [])],
      isTotpEnabled: doc.isTotpEnabled,
      isActive: doc.isActive,
      lastLoginAt: doc.lastLoginAt ?? null,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  async countAll(): Promise<number> {
    return this.staffModel.countDocuments();
  }

  async findAll(): Promise<PublicStaff[]> {
    const docs = await this.staffModel.find().sort({ createdAt: -1 }).exec();
    return docs.map((d) => this.toPublicStaff(d));
  }

  async findById(id: string): Promise<StaffUserDocument | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    return this.staffModel.findById(id).exec();
  }

  async findByEmail(email: string): Promise<StaffUserDocument | null> {
    return this.staffModel.findOne({ email: email.trim().toLowerCase() }).exec();
  }

  async findActiveByTelegramUserId(telegramUserId: string): Promise<PublicStaff | null> {
    const normalizedId = telegramUserId.trim();
    if (!normalizedId) return null;

    const staff = await this.staffModel
      .findOne({ telegramUserId: normalizedId, isActive: true })
      .exec();
    return staff ? this.toPublicStaff(staff) : null;
  }

  async findActiveByIds(ids: string[]): Promise<PublicStaff[]> {
    const validIds = ids.filter((id) => Types.ObjectId.isValid(id));
    if (validIds.length === 0) return [];

    const staff = await this.staffModel
      .find({ _id: { $in: validIds.map((id) => new Types.ObjectId(id)) }, isActive: true })
      .sort({ createdAt: -1 })
      .exec();
    return staff.map((doc) => this.toPublicStaff(doc));
  }

  /** Creates a new staff user with Argon2id password hash and immutable audit log entry. */
  async create(dto: CreateStaffDto, actor: AuditActorMeta): Promise<PublicStaff> {
    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });
    const normalizedTgId = dto.telegramUserId?.trim() || undefined;

    try {
      const created = await this.staffModel.create({
        email: dto.email.trim().toLowerCase(),
        name: dto.name.trim(),
        passwordHash,
        role: dto.role,
        ...(normalizedTgId ? { telegramUserId: normalizedTgId } : {}),
        operatorAutoRefundCap:
          dto.operatorAutoRefundCap !== undefined && dto.operatorAutoRefundCap !== null
            ? toDecimal128(dto.operatorAutoRefundCap)
            : null,
        customPermissions: dto.customPermissions ?? [],
        isActive: dto.isActive ?? true,
      });

      const snapshot = this.toPublicStaff(created);
      await this.auditService.record({
        ...actor,
        action: 'STAFF_CREATED',
        module: 'staff',
        targetId: snapshot.id,
        afterSnapshot: snapshot,
      });

      return snapshot;
    } catch (err: unknown) {
      if (isDuplicateKeyError(err)) {
        throw new ConflictException('Email or Telegram User ID already exists');
      }
      throw err;
    }
  }

  /** Updates staff attributes, handles sparse telegramUserId clearing, and records before/after audit diffs. */
  async update(id: string, dto: UpdateStaffDto, actor: AuditActorMeta): Promise<PublicStaff> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid staff id');
    }

    const existing = await this.staffModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('Staff user not found');
    }

    const beforeSnapshot = this.toPublicStaff(existing);
    const setPayload: Record<string, unknown> = {};
    const unsetPayload: Record<string, 1> = {};

    if (dto.name !== undefined) setPayload.name = dto.name.trim();
    if (dto.role !== undefined) setPayload.role = dto.role;
    if (dto.customPermissions !== undefined) setPayload.customPermissions = dto.customPermissions;
    if (dto.isActive !== undefined) setPayload.isActive = dto.isActive;
    if (dto.password !== undefined) {
      setPayload.passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });
    }
    if (dto.operatorAutoRefundCap !== undefined) {
      setPayload.operatorAutoRefundCap =
        dto.operatorAutoRefundCap === null ? null : toDecimal128(dto.operatorAutoRefundCap);
    }
    if (dto.telegramUserId !== undefined) {
      const normalized = dto.telegramUserId?.trim();
      if (normalized) {
        setPayload.telegramUserId = normalized;
      } else {
        unsetPayload.telegramUserId = 1;
      }
    }

    const updateDoc: Record<string, unknown> = {};
    if (Object.keys(setPayload).length > 0) updateDoc.$set = setPayload;
    if (Object.keys(unsetPayload).length > 0) updateDoc.$unset = unsetPayload;

    try {
      const updated =
        Object.keys(updateDoc).length > 0
          ? await this.staffModel.findByIdAndUpdate(id, updateDoc, { new: true }).exec()
          : existing;
      if (!updated) {
        throw new NotFoundException('Staff user not found');
      }

      const afterSnapshot = this.toPublicStaff(updated);
      await this.auditService.record({
        ...actor,
        action: 'STAFF_UPDATED',
        module: 'staff',
        targetId: afterSnapshot.id,
        beforeSnapshot,
        afterSnapshot,
      });

      return afterSnapshot;
    } catch (err: unknown) {
      if (isDuplicateKeyError(err)) {
        throw new ConflictException('Telegram User ID already exists');
      }
      throw err;
    }
  }

  /** Saves encrypted TOTP secret and toggles 2FA flag. */
  async setTotpSecret(
    id: string,
    totpSecretEncrypted: string | null,
    isTotpEnabled: boolean,
  ): Promise<void> {
    await this.staffModel
      .findByIdAndUpdate(id, { $set: { totpSecretEncrypted, isTotpEnabled } })
      .exec();
  }

  async touchLastLogin(id: string): Promise<void> {
    await this.staffModel.findByIdAndUpdate(id, { $set: { lastLoginAt: new Date() } }).exec();
  }

  /** Clears a staff user's TOTP secret and records an immutable audit event. */
  async resetTotp(id: string, actor: AuditActorMeta): Promise<PublicStaff> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid staff id');
    }

    const existing = await this.staffModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('Staff user not found');
    }

    const beforeSnapshot = this.toPublicStaff(existing);
    const updated = await this.staffModel
      .findByIdAndUpdate(
        id,
        { $set: { totpSecretEncrypted: null, isTotpEnabled: false } },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new NotFoundException('Staff user not found');
    }

    const afterSnapshot = this.toPublicStaff(updated);
    await this.auditService.record({
      ...actor,
      action: 'STAFF_TOTP_RESET',
      module: 'staff',
      targetId: afterSnapshot.id,
      beforeSnapshot,
      afterSnapshot,
    });

    return afterSnapshot;
  }
}
