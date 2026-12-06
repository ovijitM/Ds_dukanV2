import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../audit/audit.module';
import { Product, ProductSchema } from '../catalog/schemas/product.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import {
  announcementQueueTransportFactory,
  AnnouncementsQueueService,
} from './announcements-queue.service';
import { AnnouncementsController } from './announcements.controller';
import { AnnouncementsService } from './announcements.service';
import { ANNOUNCEMENTS_QUEUE_TRANSPORT } from './announcements.types';
import { Announcement, AnnouncementSchema } from './schemas/announcement.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Announcement.name, schema: AnnouncementSchema },
      { name: User.name, schema: UserSchema },
      { name: Product.name, schema: ProductSchema },
    ]),
    AuditModule,
  ],
  controllers: [AnnouncementsController],
  providers: [
    {
      provide: ANNOUNCEMENTS_QUEUE_TRANSPORT,
      inject: [ConfigService],
      useFactory: announcementQueueTransportFactory,
    },
    AnnouncementsQueueService,
    AnnouncementsService,
  ],
  exports: [AnnouncementsService, AnnouncementsQueueService],
})
export class AnnouncementsModule {}
