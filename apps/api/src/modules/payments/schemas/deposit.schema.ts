import { DepositExceptionCode, DepositMethod, DepositStatus } from '@dsdukan/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { toDecimal128 } from '../../../common/db/decimal128.util';

@Schema({ collection: 'deposits', timestamps: true })
export class Deposit {
  @Prop({ type: String, required: true, trim: true, uppercase: true })
  depositCode!: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(DepositMethod), required: true })
  method!: DepositMethod;

  @Prop({ type: MongooseSchema.Types.Decimal128, default: null })
  requestedAmount!: Types.Decimal128 | null;

  @Prop({
    type: MongooseSchema.Types.Decimal128,
    required: true,
    default: () => toDecimal128('0.0000'),
  })
  creditedAmount!: Types.Decimal128;

  @Prop({ type: MongooseSchema.Types.Decimal128, default: null })
  observedAmount!: Types.Decimal128 | null;

  @Prop({ type: String, default: null })
  network!: string | null;

  @Prop({ type: String, default: null, lowercase: true, trim: true })
  tokenContract!: string | null;

  @Prop({ type: String, default: null, trim: true })
  receivingAddress!: string | null;

  @Prop({ type: String, default: null, trim: true })
  senderAccountId!: string | null;

  // Omit when unset (never default to null or '') so unique sparse indexes remain sparse.
  @Prop({ type: String, required: false, trim: true })
  providerOrderId?: string;

  @Prop({ type: String, required: false, trim: true })
  providerTxId?: string;

  @Prop({ type: String, required: false, lowercase: true, trim: true })
  txHash?: string;

  @Prop({ type: Number, default: null })
  blockNumber!: number | null;

  @Prop({ type: Number, default: null })
  confirmations!: number | null;

  @Prop({
    type: String,
    enum: Object.values(DepositStatus),
    required: true,
    default: DepositStatus.PENDING,
  })
  status!: DepositStatus;

  @Prop({
    type: String,
    enum: [...Object.values(DepositExceptionCode), null],
    default: null,
  })
  exceptionCode!: DepositExceptionCode | null;

  @Prop({ type: Date, default: null })
  verifiedAt!: Date | null;

  @Prop({ type: String, default: null })
  reconciledByStaffId!: string | null;

  @Prop({ type: String, default: null })
  exceptionReason!: string | null;

  @Prop({ type: Date, default: null })
  providerTimestamp!: Date | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  providerMeta!: Record<string, unknown> | null;

  @Prop({ type: Date, default: null })
  expiresAt!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export type DepositDocument = HydratedDocument<Deposit>;
export const DepositSchema = SchemaFactory.createForClass(Deposit);

DepositSchema.index({ depositCode: 1 }, { unique: true });
DepositSchema.index({ providerTxId: 1 }, { unique: true, sparse: true });
DepositSchema.index({ providerOrderId: 1 }, { unique: true, sparse: true });
DepositSchema.index({ txHash: 1 }, { unique: true, sparse: true });
DepositSchema.index({ userId: 1, createdAt: -1 });
DepositSchema.index({ status: 1, method: 1, expiresAt: 1 });
