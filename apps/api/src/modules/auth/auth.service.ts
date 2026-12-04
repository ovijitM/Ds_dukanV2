import { createHash, randomUUID } from 'node:crypto';
import {
  EnableTotpDto,
  getEffectivePermissions,
  LoginDto,
  Permission,
  VerifyTotpDto,
} from '@dsdukan/shared';
import {
  BadRequestException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import Redis from 'ioredis';
import * as OTPAuth from 'otpauth';
import { JwtTokenService } from '../../common/auth/jwt-token.service';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import { REDIS_CLIENT } from '../../common/redis/redis.module';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { StaffUserDocument } from '../staff/schemas/staff-user.schema';
import { PublicStaff, StaffService } from '../staff/staff.service';
import { LoginRateLimiterService } from './login-rate-limiter.service';

export interface StaffSessionView extends PublicStaff {
  permissions: Permission[];
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
}

export type LoginResult =
  | { requiresTotp: true; preAuthToken: string }
  | { requiresTotp: false; staff: StaffSessionView; tokens: IssuedTokens };

const REFRESH_TTL_SECONDS = 604_800;

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function buildTotp(secretBase32: string, label: string): OTPAuth.TOTP {
  return new OTPAuth.TOTP({
    issuer: 'DSDukan',
    label,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });
}

@Injectable()
export class AuthService {
  constructor(
    private readonly staffService: StaffService,
    private readonly jwtTokenService: JwtTokenService,
    private readonly aesGcmService: AesGcmService,
    private readonly rateLimiter: LoginRateLimiterService,
    private readonly auditService: AuditService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  private toSessionView(doc: StaffUserDocument): StaffSessionView {
    return {
      ...this.staffService.toPublicStaff(doc),
      permissions: getEffectivePermissions(doc.role, doc.customPermissions),
    };
  }

  private refreshKey(familyId: string): string {
    return `auth:refresh:${familyId}`;
  }

  private async issueSession(
    staff: StaffUserDocument,
    actor: AuditActorMeta,
  ): Promise<{ staff: StaffSessionView; tokens: IssuedTokens }> {
    const staffId = staff._id.toString();
    const familyId = randomUUID();
    const jti = randomUUID();

    await this.redis.set(this.refreshKey(familyId), sha256Hex(jti), 'EX', REFRESH_TTL_SECONDS);
    await this.staffService.touchLastLogin(staffId);

    const accessToken = this.jwtTokenService.signAccessToken(staffId);
    const refreshToken = this.jwtTokenService.signRefreshToken(staffId, familyId, jti);

    await this.auditService.record({
      ...actor,
      action: 'STAFF_LOGIN',
      module: 'auth',
      targetId: staffId,
    });

    return {
      staff: this.toSessionView(staff),
      tokens: { accessToken, refreshToken },
    };
  }

  /** Verifies email + Argon2id password with brute-force limiter, triggering TOTP challenge if enabled. */
  async login(
    dto: LoginDto,
    meta: { ipAddress: string; userAgent?: string },
  ): Promise<LoginResult> {
    await this.rateLimiter.assertNotBlocked(dto.email, meta.ipAddress);

    const staff = await this.staffService.findByEmail(dto.email);
    const validPassword =
      staff && staff.isActive ? await argon2.verify(staff.passwordHash, dto.password) : false;

    if (!staff || !staff.isActive || !validPassword) {
      await this.rateLimiter.recordFailure(dto.email, meta.ipAddress);
      throw new UnauthorizedException('Invalid email or password');
    }

    await this.rateLimiter.clear(dto.email, meta.ipAddress);

    if (staff.isTotpEnabled) {
      return {
        requiresTotp: true,
        preAuthToken: this.jwtTokenService.signPreAuthToken(staff._id.toString()),
      };
    }

    const session = await this.issueSession(staff, {
      staffId: staff._id.toString(),
      staffEmail: staff.email,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    return { requiresTotp: false, ...session };
  }

  /** Completes login by validating a 6-digit TOTP code against a pre-auth token. */
  async verifyTotp(
    dto: VerifyTotpDto,
    meta: { ipAddress: string; userAgent?: string },
  ): Promise<{ staff: StaffSessionView; tokens: IssuedTokens }> {
    const payload = this.jwtTokenService.verifyPreAuthToken(dto.preAuthToken);
    const staff = await this.staffService.findById(payload.sub);
    if (!staff || !staff.isActive || !staff.isTotpEnabled || !staff.totpSecretEncrypted) {
      throw new UnauthorizedException('TOTP verification unavailable');
    }

    const secret = this.aesGcmService.decrypt(staff.totpSecretEncrypted);
    const delta = buildTotp(secret, staff.email).validate({ token: dto.code, window: 1 });
    if (delta === null) {
      throw new UnauthorizedException('Invalid TOTP code');
    }

    return this.issueSession(staff, {
      staffId: staff._id.toString(),
      staffEmail: staff.email,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  }

  /** Rotates refresh token and wipes the entire token family if replay is detected. */
  async refresh(refreshToken: string | undefined): Promise<{ staff: StaffSessionView; tokens: IssuedTokens }> {
    if (!refreshToken) {
      throw new UnauthorizedException('Missing refresh cookie');
    }

    const payload = this.jwtTokenService.verifyRefreshToken(refreshToken);
    if (!payload.familyId || !payload.jti) {
      throw new UnauthorizedException('Malformed refresh claims');
    }

    const staff = await this.staffService.findById(payload.sub);
    if (!staff || !staff.isActive) {
      await this.redis.del(this.refreshKey(payload.familyId));
      throw new UnauthorizedException('Staff session inactive');
    }

    const key = this.refreshKey(payload.familyId);
    const storedHash = await this.redis.get(key);
    if (!storedHash || storedHash !== sha256Hex(payload.jti)) {
      await this.redis.del(key);
      throw new UnauthorizedException('Refresh token invalid or replayed');
    }

    const nextJti = randomUUID();
    await this.redis.set(key, sha256Hex(nextJti), 'EX', REFRESH_TTL_SECONDS);

    return {
      staff: this.toSessionView(staff),
      tokens: {
        accessToken: this.jwtTokenService.signAccessToken(staff._id.toString()),
        refreshToken: this.jwtTokenService.signRefreshToken(
          staff._id.toString(),
          payload.familyId,
          nextJti,
        ),
      },
    };
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    try {
      const payload = this.jwtTokenService.verifyRefreshToken(refreshToken);
      if (payload.familyId) {
        await this.redis.del(this.refreshKey(payload.familyId));
      }
    } catch {
      // Ignore expired/invalid cookies during logout
    }
  }

  async getMe(staffId: string): Promise<StaffSessionView> {
    const staff = await this.staffService.findById(staffId);
    if (!staff || !staff.isActive) {
      throw new UnauthorizedException('Staff session inactive');
    }
    return this.toSessionView(staff);
  }

  setupTotp(email: string): { secret: string; otpauthUrl: string } {
    const secret = new OTPAuth.Secret({ size: 20 }).base32;
    const otpauthUrl = buildTotp(secret, email).toString();
    return { secret, otpauthUrl };
  }

  /** Enables TOTP 2FA for the signed-in staff user after verifying a live 6-digit code. */
  async enableTotp(
    actor: AuditActorMeta,
    dto: EnableTotpDto,
  ): Promise<{ isTotpEnabled: boolean }> {
    const staff = await this.staffService.findById(actor.staffId);
    if (!staff || !staff.isActive) {
      throw new UnauthorizedException('Staff session inactive');
    }

    const delta = buildTotp(dto.secret, staff.email).validate({ token: dto.code, window: 1 });
    if (delta === null) {
      throw new BadRequestException('Invalid verification code for supplied secret');
    }

    const encrypted = this.aesGcmService.encrypt(dto.secret);
    await this.staffService.setTotpSecret(actor.staffId, encrypted, true);
    await this.auditService.record({
      ...actor,
      action: 'STAFF_TOTP_ENABLED',
      module: 'auth',
      targetId: actor.staffId,
    });
    return { isTotpEnabled: true };
  }
}
