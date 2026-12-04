import { Global, Module } from '@nestjs/common';
import { JwtCookieAuthGuard } from '../../common/auth/jwt-cookie-auth.guard';
import { JwtTokenService } from '../../common/auth/jwt-token.service';
import { PermissionsGuard } from '../../common/auth/permissions.guard';
import { StaffModule } from '../staff/staff.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { LoginRateLimiterService } from './login-rate-limiter.service';

@Global()
@Module({
  imports: [StaffModule],
  controllers: [AuthController],
  providers: [
    JwtTokenService,
    JwtCookieAuthGuard,
    PermissionsGuard,
    LoginRateLimiterService,
    AuthService,
  ],
  exports: [JwtTokenService, JwtCookieAuthGuard, PermissionsGuard],
})
export class AuthModule {}
