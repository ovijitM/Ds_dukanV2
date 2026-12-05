import { OrderBotStatus } from '@dsdukan/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'order_bots', timestamps: true })
export class OrderBot {
  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, required: true })
  botTelegramId!: string;

  @Prop({ type: String, required: true, trim: true })
  botUsername!: string;

  @Prop({ type: String, required: true })
  tokenEncrypted!: string;

  @Prop({ type: String, required: true })
  webhookSecretEncrypted!: string;

  @Prop({ type: String, enum: Object.values(OrderBotStatus), default: OrderBotStatus.INACTIVE })
  status!: OrderBotStatus;

  @Prop({ type: Boolean, default: false })
  isWebhookEnabled!: boolean;

  @Prop({ type: String, default: null })
  lastError!: string | null;

  @Prop({ type: Date, default: null })
  lastHealthCheckAt!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export type OrderBotDocument = HydratedDocument<OrderBot>;
export const OrderBotSchema = SchemaFactory.createForClass(OrderBot);
OrderBotSchema.index({ botTelegramId: 1 }, { unique: true });
OrderBotSchema.index({ botUsername: 1 }, { unique: true });
OrderBotSchema.index({ status: 1 });
