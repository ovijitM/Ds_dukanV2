import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { StaffUser, StaffUserSchema } from './schemas/staff-user.schema';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

@Global()
@Module({
  imports: [MongooseModule.forFeature([{ name: StaffUser.name, schema: StaffUserSchema }])],
  controllers: [StaffController],
  providers: [StaffService],
  exports: [StaffService],
})
export class StaffModule {}
