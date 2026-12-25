import {
  CustomerInfoPromptType,
  FulfillmentMode,
  OrderStatus,
  ReferralCommissionStatus,
} from '@dsdukan/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { toDecimal128 } from '../../../common/db/decimal128.util';

export interface OrderFulfillmentMeta {
  providerKey?: string;
  sparkJobId?: string;
  sparkPicks?: Record<string, number>;
  apiJobStartedAt?: string;
  midasbuyOrderNumbers?: string[];
  characName?: string;
  targetUc?: number;
  expectedCodes?: number;
  creditedUc?: number;
  remainingUc?: number;
  errorCodes?: string[];
  fallbackReason?: string;
}

@Schema({ _id: false })
export class OrderTimelineEntry {
  @Prop({ type: String, enum: Object.values(OrderStatus), required: true })
  status!: OrderStatus;

  @Prop({ type: String, required: true })
  actor!: string;

  @Prop({ type: String, default: '' })
  note!: string;

  @Prop({ type: Date, required: true, default: () => new Date() })
  at!: Date;
}

export const OrderTimelineEntrySchema = SchemaFactory.createForClass(OrderTimelineEntry);

@Schema({ collection: 'orders', timestamps: true })
export class Order {
  @Prop({ type: String, required: true, trim: true })
  orderCode!: string;

  @Prop({ type: Number, required: false })
  globalOrderNumber?: number;

  @Prop({ type: Number, required: false })
  productDailyOrderNumber?: number;

  @Prop({ type: String, required: true, trim: true })
  idempotencyKey!: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Product', required: true })
  productId!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Package', required: true })
  packageId!: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 1 })
  quantity!: number;

  @Prop({ type: MongooseSchema.Types.Decimal128, required: true })
  unitPrice!: Types.Decimal128;

  @Prop({ type: MongooseSchema.Types.Decimal128, required: false })
  unitCostPrice?: Types.Decimal128;

  @Prop({ type: MongooseSchema.Types.Decimal128, required: true })
  totalAmount!: Types.Decimal128;

  @Prop({ type: MongooseSchema.Types.Decimal128, default: () => toDecimal128('0.0000') })
  refundedAmount!: Types.Decimal128;

  @Prop({ type: Number, default: 0, min: 0 })
  refundedQuantity!: number;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  customerInputsPlain!: Record<string, string>;

  @Prop({ type: String, default: null })
  customerInputsEncrypted!: string | null;

  @Prop({ type: Date, default: null })
  customerInputsPurgedAt!: Date | null;

  @Prop({ type: String, enum: Object.values(FulfillmentMode), required: true })
  fulfillmentMode!: FulfillmentMode;

  @Prop({ type: String, enum: Object.values(OrderStatus), required: true })
  status!: OrderStatus;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  assignedGroupId!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  assignedOrderBotId!: Types.ObjectId | null;

  @Prop({ type: Number, default: null })
  groupMessageId!: number | null;

  @Prop({ type: Number, default: null })
  customerMessageId!: number | null;

  @Prop({ type: String, default: null })
  claimedByOperatorTelegramId!: string | null;

  @Prop({ type: String, default: null })
  claimedByStaffId!: string | null;

  @Prop({ type: String, default: null })
  claimedByActorLabel!: string | null;

  @Prop({ type: Date, default: null })
  claimedAt!: Date | null;

  @Prop({
    type: String,
    enum: ['NONE', 'AWAITING_QR', 'QR_SENT', 'SCAN_DONE', 'QR_EXPIRED'],
    default: 'NONE',
  })
  qrStatus!: 'NONE' | 'AWAITING_QR' | 'QR_SENT' | 'SCAN_DONE' | 'QR_EXPIRED';

  @Prop({ type: Boolean, default: false })
  awaitingCustomerInfo!: boolean;

  @Prop({ type: Date, default: null })
  customerInfoRequestedAt!: Date | null;

  @Prop({
    type: String,
    enum: [...Object.values(CustomerInfoPromptType), null],
    default: null,
  })
  customerInfoPromptType!: CustomerInfoPromptType | null;

  @Prop({ type: Number, default: 0 })
  slaPausedDurationMs!: number;

  @Prop({ type: Date, default: null })
  slaWarnedAt!: Date | null;

  @Prop({ type: String, default: null })
  deliveryDataEncrypted!: string | null;

  // Omit when absent (never default to null) so { externalApiRef: 1 } sparse index remains sparse.
  @Prop({ type: String, required: false })
  externalApiRef?: string;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  fulfillmentMeta!: OrderFulfillmentMeta | null;

  @Prop({ type: String, default: null })
  failureReason!: string | null;

  @Prop({ type: Boolean, default: false })
  referralCommissionPaid!: boolean;

  @Prop({
    type: String,
    enum: Object.values(ReferralCommissionStatus),
    default: ReferralCommissionStatus.NONE,
  })
  referralCommissionStatus!: ReferralCommissionStatus;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null })
  referralReferrerId!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  referralCommissionPaidAt!: Date | null;

  @Prop({ type: Number, default: 0 })
  referralCommissionRatePct!: number;

  @Prop({ type: MongooseSchema.Types.Decimal128, default: () => toDecimal128('0.0000') })
  referralCommissionAmount!: Types.Decimal128;

  @Prop({ type: Boolean, default: false })
  referralCommissionClawedBack!: boolean;

  @Prop({ type: [OrderTimelineEntrySchema], default: [] })
  statusTimeline!: OrderTimelineEntry[];

  createdAt!: Date;
  updatedAt!: Date;
}

export type OrderDocument = HydratedDocument<Order>;
export const OrderSchema = SchemaFactory.createForClass(Order);

OrderSchema.index({ orderCode: 1 }, { unique: true });
OrderSchema.index({ idempotencyKey: 1 }, { unique: true });
OrderSchema.index({ userId: 1, createdAt: -1 });
OrderSchema.index({ status: 1, fulfillmentMode: 1, createdAt: 1 });
OrderSchema.index({ assignedOrderBotId: 1, status: 1 });
OrderSchema.index({ status: 1, claimedAt: 1 });
OrderSchema.index({ status: 1, updatedAt: 1, customerInputsPurgedAt: 1 });
OrderSchema.index({ externalApiRef: 1 }, { sparse: true });
OrderSchema.index({ referralCommissionStatus: 1, referralReferrerId: 1 });
