import { UpdateSettingsDto } from '@dsdukan/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { fromDecimal128, toDecimal128 } from '../../common/db/decimal128.util';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { SystemSettings, SystemSettingsDocument } from './schemas/system-settings.schema';

export interface SystemSettingsView {
  key: string;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  manualFulfillmentEnabled: boolean;
  manualFulfillmentOfflineMessage: string;
  minDepositUsdt: string;
  binanceNoteGraceMinutes: number;
  depositLookbackHours: number;
  binancePayId: string;
  bybitUid: string;
  bep20ReceivingAddress: string;
  manualSlaMinutes: number;
  customerOtpReminderMinutes: number;
  customerOtpTimeoutMinutes: number;
  maxOpenTicketsPerUser: number;
  staffSupportGroupChatId: string | null;
  opsAlertChatId: string | null;
  tiktokContactUsername: string | null;
  updatedByStaffId: string | null;
  updatedAt: Date;
}

@Injectable()
export class SettingsService {
  private cachedView: SystemSettingsView | null = null;

  constructor(
    @InjectModel(SystemSettings.name)
    private readonly settingsModel: Model<SystemSettingsDocument>,
    private readonly auditService: AuditService,
  ) {}

  private toView(doc: SystemSettingsDocument): SystemSettingsView {
    return {
      key: doc.key,
      maintenanceMode: doc.maintenanceMode,
      maintenanceMessage: doc.maintenanceMessage,
      manualFulfillmentEnabled: doc.manualFulfillmentEnabled ?? true,
      manualFulfillmentOfflineMessage:
        doc.manualFulfillmentOfflineMessage ||
        'Manual fulfillment is temporarily offline while our team is away. Auto-delivery products remain available 24/7. Please check back shortly.',
      minDepositUsdt: fromDecimal128(doc.minDepositUsdt),
      binanceNoteGraceMinutes: doc.binanceNoteGraceMinutes,
      depositLookbackHours: doc.depositLookbackHours,
      binancePayId: doc.binancePayId,
      bybitUid: doc.bybitUid,
      bep20ReceivingAddress: doc.bep20ReceivingAddress,
      manualSlaMinutes: doc.manualSlaMinutes,
      customerOtpReminderMinutes: doc.customerOtpReminderMinutes,
      customerOtpTimeoutMinutes: doc.customerOtpTimeoutMinutes,
      maxOpenTicketsPerUser: doc.maxOpenTicketsPerUser,
      staffSupportGroupChatId: doc.staffSupportGroupChatId ?? null,
      opsAlertChatId: doc.opsAlertChatId ?? null,
      tiktokContactUsername: doc.tiktokContactUsername ?? null,
      updatedByStaffId: doc.updatedByStaffId ?? null,
      updatedAt: doc.updatedAt,
    };
  }

  /** Ensures singleton key='global' settings document exists idempotently. */
  async ensureDefaults(): Promise<SystemSettingsView> {
    const doc = await this.settingsModel
      .findOneAndUpdate(
        { key: 'global' },
        { $setOnInsert: { key: 'global' } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .exec();
    const view = this.toView(doc);
    this.cachedView = view;
    return view;
  }

  async getSettings(): Promise<SystemSettingsView> {
    if (this.cachedView) {
      return this.cachedView;
    }
    return this.ensureDefaults();
  }

  /** Queries MongoDB directly and refreshes the in-process cache for cross-process workers. */
  async getFreshSettings(): Promise<SystemSettingsView> {
    return this.ensureDefaults();
  }

  /** Updates live operational parameters, refreshes cache, and logs before/after snapshots. */
  async updateSettings(
    dto: UpdateSettingsDto,
    actor: AuditActorMeta,
  ): Promise<SystemSettingsView> {
    const before = await this.ensureDefaults();
    const setPayload: Record<string, unknown> = {
      updatedByStaffId: actor.staffId,
    };

    if (dto.maintenanceMode !== undefined) setPayload.maintenanceMode = dto.maintenanceMode;
    if (dto.maintenanceMessage !== undefined) setPayload.maintenanceMessage = dto.maintenanceMessage;
    if (dto.manualFulfillmentEnabled !== undefined) {
      setPayload.manualFulfillmentEnabled = dto.manualFulfillmentEnabled;
    }
    if (dto.manualFulfillmentOfflineMessage !== undefined) {
      setPayload.manualFulfillmentOfflineMessage = dto.manualFulfillmentOfflineMessage;
    }
    if (dto.minDepositUsdt !== undefined) {
      setPayload.minDepositUsdt = toDecimal128(dto.minDepositUsdt);
    }
    if (dto.binanceNoteGraceMinutes !== undefined) {
      setPayload.binanceNoteGraceMinutes = dto.binanceNoteGraceMinutes;
    }
    if (dto.depositLookbackHours !== undefined) {
      setPayload.depositLookbackHours = dto.depositLookbackHours;
    }
    if (dto.binancePayId !== undefined) setPayload.binancePayId = dto.binancePayId;
    if (dto.bybitUid !== undefined) setPayload.bybitUid = dto.bybitUid;
    if (dto.bep20ReceivingAddress !== undefined) {
      setPayload.bep20ReceivingAddress = dto.bep20ReceivingAddress;
    }
    if (dto.manualSlaMinutes !== undefined) setPayload.manualSlaMinutes = dto.manualSlaMinutes;
    if (dto.customerOtpReminderMinutes !== undefined) {
      setPayload.customerOtpReminderMinutes = dto.customerOtpReminderMinutes;
    }
    if (dto.customerOtpTimeoutMinutes !== undefined) {
      setPayload.customerOtpTimeoutMinutes = dto.customerOtpTimeoutMinutes;
    }
    if (dto.maxOpenTicketsPerUser !== undefined) {
      setPayload.maxOpenTicketsPerUser = dto.maxOpenTicketsPerUser;
    }
    if (dto.staffSupportGroupChatId !== undefined) {
      setPayload.staffSupportGroupChatId = dto.staffSupportGroupChatId;
    }
    if (dto.opsAlertChatId !== undefined) {
      setPayload.opsAlertChatId = dto.opsAlertChatId;
    }
    if (dto.tiktokContactUsername !== undefined) {
      const cleaned = dto.tiktokContactUsername?.trim().replace(/^@+/, '') || '';
      setPayload.tiktokContactUsername = cleaned ? `@${cleaned}` : null;
    }

    const updatedDoc = await this.settingsModel
      .findOneAndUpdate({ key: 'global' }, { $set: setPayload }, { new: true })
      .exec();

    const after = updatedDoc ? this.toView(updatedDoc) : await this.ensureDefaults();
    this.cachedView = after;

    await this.auditService.record({
      ...actor,
      action: 'SETTINGS_UPDATED',
      module: 'settings',
      targetId: 'global',
      beforeSnapshot: before,
      afterSnapshot: after,
    });

    return after;
  }
}
