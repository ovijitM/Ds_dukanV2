import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { toDecimal128 } from '../../../common/db/decimal128.util';

@Schema({ collection: 'system_settings', timestamps: true })
export class SystemSettings {
  @Prop({ type: String, default: 'global' })
  key!: string;

  @Prop({ type: Boolean, default: false })
  maintenanceMode!: boolean;

  @Prop({
    type: String,
    default: 'Store is temporarily under maintenance. Please check back shortly.',
  })
  maintenanceMessage!: string;

  @Prop({ type: Boolean, default: true })
  manualFulfillmentEnabled!: boolean;

  @Prop({
    type: String,
    default:
      'Manual fulfillment is temporarily offline while our team is away. Auto-delivery products remain available 24/7. Please check back shortly.',
  })
  manualFulfillmentOfflineMessage!: string;

  @Prop({ type: MongooseSchema.Types.Decimal128, default: () => toDecimal128('1.0000') })
  minDepositUsdt!: Types.Decimal128;

  @Prop({ type: Number, default: 120 })
  binanceNoteGraceMinutes!: number;

  @Prop({ type: Number, default: 24 })
  depositLookbackHours!: number;

  @Prop({ type: String, default: '' })
  binancePayId!: string;

  @Prop({ type: String, default: '' })
  bybitUid!: string;

  @Prop({ type: String, default: '' })
  bep20ReceivingAddress!: string;

  @Prop({ type: Number, default: 20 })
  manualSlaMinutes!: number;

  @Prop({ type: Number, default: 10 })
  customerOtpReminderMinutes!: number;

  @Prop({ type: Number, default: 30 })
  customerOtpTimeoutMinutes!: number;

  @Prop({ type: Number, default: 3 })
  maxOpenTicketsPerUser!: number;

  @Prop({ type: String, default: null })
  staffSupportGroupChatId!: string | null;

  @Prop({ type: String, default: null })
  opsAlertChatId!: string | null;

  @Prop({ type: String, default: null })
  tiktokContactUsername!: string | null;

  @Prop({ type: String, default: null })
  updatedByStaffId!: string | null;

  updatedAt!: Date;
}

export type SystemSettingsDocument = HydratedDocument<SystemSettings>;
export const SystemSettingsSchema = SchemaFactory.createForClass(SystemSettings);

SystemSettingsSchema.index({ key: 1 }, { unique: true });
