import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';

@Schema({ collection: 'admin_audit_logs', timestamps: false })
export class AdminAuditLog {
  @Prop({ type: String, required: true })
  staffId!: string;

  @Prop({ type: String, required: true })
  staffEmail!: string;

  @Prop({ type: String, required: true })
  action!: string;

  @Prop({ type: String, required: true })
  module!: string;

  @Prop({ type: String, required: false })
  targetId?: string;

  @Prop({ type: MongooseSchema.Types.Mixed, required: false })
  beforeSnapshot?: unknown;

  @Prop({ type: MongooseSchema.Types.Mixed, required: false })
  afterSnapshot?: unknown;

  @Prop({ type: String, required: false })
  ipAddress?: string;

  @Prop({ type: String, required: false })
  userAgent?: string;

  @Prop({ type: Date, default: () => new Date() })
  createdAt!: Date;
}

export type AdminAuditLogDocument = HydratedDocument<AdminAuditLog>;
export const AdminAuditLogSchema = SchemaFactory.createForClass(AdminAuditLog);

AdminAuditLogSchema.index({ createdAt: -1 });
AdminAuditLogSchema.index({ staffId: 1, createdAt: -1 });
AdminAuditLogSchema.index({ module: 1, targetId: 1 });
