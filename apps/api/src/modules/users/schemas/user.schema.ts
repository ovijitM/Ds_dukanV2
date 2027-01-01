import { UserStatus } from '@dsdukan/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { toDecimal128 } from '../../../common/db/decimal128.util';

@Schema({ _id: false })
export class UserReferralStats {
  @Prop({ type: Number, default: 0 })
  totalReferred!: number;

  @Prop({ type: Number, default: 0 })
  qualifiedReferred!: number;

  @Prop({ type: MongooseSchema.Types.Decimal128, default: () => toDecimal128('0.0000') })
  totalEarned!: Types.Decimal128;

  @Prop({ type: MongooseSchema.Types.Decimal128, default: () => toDecimal128('0.0000') })
  pendingEarned!: Types.Decimal128;
}

export const UserReferralStatsSchema = SchemaFactory.createForClass(UserReferralStats);

@Schema({ collection: 'users', timestamps: true })
export class User {
  @Prop({ type: String, required: true, trim: true })
  telegramId!: string;

  @Prop({ type: String, default: null, trim: true })
  username!: string | null;

  @Prop({ type: String, default: null, trim: true })
  firstName!: string | null;

  @Prop({ type: String, default: null, trim: true })
  lastName!: string | null;

  @Prop({ type: MongooseSchema.Types.Decimal128, default: () => toDecimal128('0.0000') })
  walletBalance!: Types.Decimal128;

  @Prop({ type: String, required: true, uppercase: true, trim: true })
  referralCode!: string;

  @Prop({ type: Number, default: 0 })
  supportTicketMutex!: number;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null })
  referredBy!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  referralQualifiedAt!: Date | null;

  @Prop({
    type: UserReferralStatsSchema,
    default: () => ({
      totalReferred: 0,
      qualifiedReferred: 0,
      totalEarned: toDecimal128('0.0000'),
      pendingEarned: toDecimal128('0.0000'),
    }),
  })
  referralStats!: UserReferralStats;

  @Prop({ type: String, enum: Object.values(UserStatus), default: UserStatus.ACTIVE })
  status!: UserStatus;

  @Prop({ type: Boolean, default: false })
  isVip!: boolean;

  @Prop({ type: String, default: null })
  restrictionReason!: string | null;

  @Prop({ type: Boolean, default: false })
  referralCommissionRestricted!: boolean;

  @Prop({ type: String, default: null })
  referralCommissionRestrictedReason!: string | null;

  @Prop({ type: Date, default: () => new Date() })
  lastActiveAt!: Date;

  createdAt!: Date;
  updatedAt!: Date;
}

export type UserDocument = HydratedDocument<User>;
export const UserSchema = SchemaFactory.createForClass(User);

UserSchema.index({ telegramId: 1 }, { unique: true });
UserSchema.index({ referralCode: 1 }, { unique: true });
UserSchema.index({ referredBy: 1 });
UserSchema.index({ status: 1, createdAt: -1 });
UserSchema.index({ walletBalance: 1, _id: 1 });
