import { TicketStatus, TicketTopic } from '@dsdukan/shared';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ _id: false })
export class TicketAttachment {
  @Prop({ type: String, required: true }) telegramFileId!: string;
  @Prop({ type: String, required: true }) mimeType!: string;
  @Prop({ type: String, required: true }) fileName!: string;
  @Prop({ type: String, enum: ['PHOTO', 'DOCUMENT'], required: true }) mediaType!: 'PHOTO' | 'DOCUMENT';
}
export const TicketAttachmentSchema = SchemaFactory.createForClass(TicketAttachment);

@Schema({ _id: false })
export class SupportTicketMessage {
  @Prop({ type: String, enum: ['CUSTOMER', 'STAFF'], required: true }) senderType!: 'CUSTOMER' | 'STAFF';
  @Prop({ type: String, required: true }) senderId!: string;
  @Prop({ type: String, default: '' }) text!: string;
  @Prop({ type: [TicketAttachmentSchema], default: [] }) attachments!: TicketAttachment[];
  @Prop({ type: Date, default: () => new Date() }) at!: Date;
}
export const SupportTicketMessageSchema = SchemaFactory.createForClass(SupportTicketMessage);

@Schema({ collection: 'support_tickets', timestamps: true })
export class SupportTicket {
  @Prop({ type: String, required: true }) ticketCode!: string;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true }) userId!: Types.ObjectId;
  @Prop({ type: String, enum: Object.values(TicketTopic), required: true }) topic!: TicketTopic;
  @Prop({ type: MongooseSchema.Types.ObjectId, default: null }) relatedOrderId!: Types.ObjectId | null;
  @Prop({ type: MongooseSchema.Types.ObjectId, default: null }) relatedDepositId!: Types.ObjectId | null;
  @Prop({ type: String, enum: Object.values(TicketStatus), default: TicketStatus.OPEN }) status!: TicketStatus;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'StaffUser', default: null }) assignedStaffId!: Types.ObjectId | null;
  @Prop({ type: [SupportTicketMessageSchema], default: [] }) messages!: SupportTicketMessage[];
  createdAt!: Date;
  updatedAt!: Date;
}

export type SupportTicketDocument = HydratedDocument<SupportTicket>;
export const SupportTicketSchema = SchemaFactory.createForClass(SupportTicket);
SupportTicketSchema.index({ ticketCode: 1 }, { unique: true });
SupportTicketSchema.index({ userId: 1, status: 1 });
SupportTicketSchema.index({ status: 1, updatedAt: -1 });
