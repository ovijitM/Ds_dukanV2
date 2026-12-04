import { StockItemStatus } from '@dsdukan/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ collection: 'stock_items', timestamps: true })
export class StockItem {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Product', required: true })
  productId!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Package', required: true })
  packageId!: Types.ObjectId;

  @Prop({ type: String, required: true })
  payloadEncrypted!: string;

  @Prop({ type: String, required: true })
  payloadHash!: string;

  @Prop({ type: String, required: true })
  maskedPreview!: string;

  @Prop({
    type: String,
    enum: Object.values(StockItemStatus),
    default: StockItemStatus.AVAILABLE,
    required: true,
  })
  status!: StockItemStatus;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Order', required: false })
  orderId?: Types.ObjectId;

  @Prop({ type: String, required: true })
  uploadedByStaffId!: string;

  @Prop({ type: Date, required: false })
  assignedAt?: Date;

  createdAt!: Date;
  updatedAt!: Date;
}

export type StockItemDocument = HydratedDocument<StockItem>;
export const StockItemSchema = SchemaFactory.createForClass(StockItem);

StockItemSchema.index({ payloadHash: 1 }, { unique: true });
StockItemSchema.index({ orderId: 1 }, { sparse: true });
StockItemSchema.index({ packageId: 1, status: 1, createdAt: 1 });
StockItemSchema.index({ productId: 1, createdAt: -1 });
