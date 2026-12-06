import {
  AnnouncementAudience,
  AnnouncementButtonType,
  AnnouncementStatus,
} from '@dsdukan/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ collection: 'announcements', timestamps: true })
export class Announcement {
  @Prop({ type: String, required: true, trim: true })
  title!: string;

  @Prop({ type: String, required: true })
  messageHtml!: string;

  @Prop({ type: String, default: null, trim: true })
  bannerImageUrl!: string | null;

  @Prop({
    type: String,
    enum: Object.values(AnnouncementAudience),
    required: true,
  })
  audience!: AnnouncementAudience;

  @Prop({ type: [String], default: [] })
  customTelegramIds!: string[];

  @Prop({
    type: String,
    enum: Object.values(AnnouncementButtonType),
    default: AnnouncementButtonType.NONE,
  })
  buttonType!: AnnouncementButtonType;

  @Prop({ type: String, default: null, trim: true })
  buttonText!: string | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Product', default: null })
  buttonProductId!: Types.ObjectId | null;

  @Prop({ type: String, default: null, trim: true })
  buttonUrl!: string | null;

  @Prop({
    type: String,
    enum: Object.values(AnnouncementStatus),
    default: AnnouncementStatus.QUEUED,
  })
  status!: AnnouncementStatus;

  @Prop({ type: Number, default: 0 })
  totalRecipients!: number;

  @Prop({ type: Number, default: 0 })
  sentCount!: number;

  @Prop({ type: Number, default: 0 })
  blockedCount!: number;

  @Prop({ type: Number, default: 0 })
  failedCount!: number;

  @Prop({ type: String, default: null })
  lastError!: string | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'StaffUser', required: true })
  createdByStaffId!: Types.ObjectId;

  @Prop({ type: String, required: true })
  createdByEmail!: string;

  @Prop({ type: Date, default: null })
  startedAt!: Date | null;

  @Prop({ type: Date, default: null })
  completedAt!: Date | null;

  @Prop({ type: Date, default: null })
  cancelledAt!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export type AnnouncementDocument = HydratedDocument<Announcement>;
export const AnnouncementSchema = SchemaFactory.createForClass(Announcement);

AnnouncementSchema.index({ createdAt: -1 });
AnnouncementSchema.index({ status: 1, createdAt: -1 });
