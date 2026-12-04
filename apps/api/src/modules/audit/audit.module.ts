import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';
import { AdminAuditLog, AdminAuditLogSchema } from './schemas/admin-audit-log.schema';

@Global()
@Module({
  imports: [MongooseModule.forFeature([{ name: AdminAuditLog.name, schema: AdminAuditLogSchema }])],
  controllers: [AuditController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
