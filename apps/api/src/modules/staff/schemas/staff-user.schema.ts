import { StaffRole } from '@dsdukan/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ collection: 'staff_users', timestamps: true })
export class StaffUser {
  @Prop({ type: String, required: true, lowercase: true, trim: true })
  email!: string;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, required: true })
  passwordHash!: string;

  @Prop({ type: String, enum: Object.values(StaffRole), required: true })
  role!: StaffRole;

  @Prop({ type: String, required: false })
  telegramUserId?: string;

  @Prop({ type: MongooseSchema.Types.Decimal128, default: null })
  operatorAutoRefundCap!: Types.Decimal128 | null;

  @Prop({ type: [String], default: [] })
  customPermissions!: string[];

  @Prop({ type: String, default: null })
  totpSecretEncrypted!: string | null;

  @Prop({ type: Boolean, default: false })
  isTotpEnabled!: boolean;

  @Prop({ type: Boolean, default: true })
  isActive!: boolean;

  @Prop({ type: Date, default: null })
  lastLoginAt!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export type StaffUserDocument = HydratedDocument<StaffUser>;
export const StaffUserSchema = SchemaFactory.createForClass(StaffUser);

StaffUserSchema.index({ email: 1 }, { unique: true });
StaffUserSchema.index({ telegramUserId: 1 }, { unique: true, sparse: true });
StaffUserSchema.index({ role: 1, isActive: 1 });
