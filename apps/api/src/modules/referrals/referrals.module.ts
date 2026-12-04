import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { WalletModule } from '../wallet/wallet.module';
import { ReferralsService } from './referrals.service';

@Module({
  imports: [UsersModule, WalletModule],
  providers: [ReferralsService],
  exports: [ReferralsService],
})
export class ReferralsModule {}
