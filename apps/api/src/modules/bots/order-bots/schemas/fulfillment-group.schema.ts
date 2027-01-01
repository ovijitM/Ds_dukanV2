import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ collection: 'fulfillment_groups', timestamps: true })
export class FulfillmentGroup {
  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, default: null, trim: true })
  presetKey!: string | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'OrderBot', default: null })
  orderBotId!: Types.ObjectId | null;

  @Prop({ type: String, required: true, trim: true })
  telegramChatId!: string;

  @Prop({ type: Number, default: null })
  messageThreadId!: number | null;

  @Prop({ type: [MongooseSchema.Types.ObjectId], default: [] })
  assignedCategoryIds!: Types.ObjectId[];

  @Prop({ type: Boolean, default: true })
  isActive!: boolean;

  /** Set when the group is removed; the document is kept so order history and reports can name it. */
  @Prop({ type: Date, default: null })
  archivedAt!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export type FulfillmentGroupDocument = HydratedDocument<FulfillmentGroup>;
export const FulfillmentGroupSchema = SchemaFactory.createForClass(FulfillmentGroup);
FulfillmentGroupSchema.index({ telegramChatId: 1, messageThreadId: 1 }, { unique: true });
FulfillmentGroupSchema.index({ orderBotId: 1 });
FulfillmentGroupSchema.index({ assignedCategoryIds: 1 });
