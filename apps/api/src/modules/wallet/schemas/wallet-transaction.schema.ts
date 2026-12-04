import { WalletReferenceType, WalletTxType } from '@dsdukan/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ collection: 'wallet_transactions', timestamps: false })
export class WalletTransaction {
  @Prop({ type: String, required: true, trim: true })
  txCode!: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(WalletTxType), required: true })
  type!: WalletTxType;

  @Prop({ type: MongooseSchema.Types.Decimal128, required: true })
  amount!: Types.Decimal128;

  @Prop({ type: MongooseSchema.Types.Decimal128, required: true })
  balanceBefore!: Types.Decimal128;

  @Prop({ type: MongooseSchema.Types.Decimal128, required: true })
  balanceAfter!: Types.Decimal128;

  @Prop({ type: String, enum: Object.values(WalletReferenceType), required: true })
  referenceType!: WalletReferenceType;

  @Prop({ type: String, required: true, trim: true })
  referenceId!: string;

  @Prop({ type: String, required: true, trim: true })
  idempotencyKey!: string;

  @Prop({ type: String, default: null })
  performedByStaffId!: string | null;

  @Prop({ type: String, required: true, trim: true })
  note!: string;

  @Prop({ type: Date, default: () => new Date() })
  createdAt!: Date;
}

export type WalletTransactionDocument = HydratedDocument<WalletTransaction>;
export const WalletTransactionSchema = SchemaFactory.createForClass(WalletTransaction);

WalletTransactionSchema.index({ txCode: 1 }, { unique: true });
WalletTransactionSchema.index({ idempotencyKey: 1 }, { unique: true });
WalletTransactionSchema.index({ userId: 1, createdAt: -1 });
WalletTransactionSchema.index({ type: 1, createdAt: -1 });
