import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type JwtTokenType = 'access' | 'refresh' | 'preauth';

export interface JwtPayload {
  sub: string;
  typ: JwtTokenType;
  jti?: string;
  familyId?: string;
  iat: number;
  exp: number;
}

const ACCESS_TTL_SECONDS = 900;
const REFRESH_TTL_SECONDS = 604_800;
const PREAUTH_TTL_SECONDS = 300;

@Injectable()
export class JwtTokenService {
  private readonly accessSecret: string;
  private readonly refreshSecret: string;

  constructor(config: ConfigService) {
    this.accessSecret = config.getOrThrow<string>('JWT_ACCESS_SECRET');
    this.refreshSecret = config.getOrThrow<string>('JWT_REFRESH_SECRET');
  }

  signAccessToken(staffId: string): string {
    return this.sign({ sub: staffId, typ: 'access' }, this.accessSecret, ACCESS_TTL_SECONDS);
  }

  verifyAccessToken(token: string): JwtPayload {
    return this.verify(token, this.accessSecret, 'access');
  }

  signRefreshToken(staffId: string, familyId: string, jti: string): string {
    return this.sign(
      { sub: staffId, typ: 'refresh', familyId, jti },
      this.refreshSecret,
      REFRESH_TTL_SECONDS,
    );
  }

  verifyRefreshToken(token: string): JwtPayload {
    return this.verify(token, this.refreshSecret, 'refresh');
  }

  signPreAuthToken(staffId: string): string {
    return this.sign({ sub: staffId, typ: 'preauth' }, this.accessSecret, PREAUTH_TTL_SECONDS);
  }

  verifyPreAuthToken(token: string): JwtPayload {
    return this.verify(token, this.accessSecret, 'preauth');
  }

  private sign(
    claims: Omit<JwtPayload, 'iat' | 'exp'>,
    secret: string,
    ttlSeconds: number,
  ): string {
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({ ...claims, iat: now, exp: now + ttlSeconds }),
    ).toString('base64url');
    const signingInput = `${header}.${payload}`;
    const signature = createHmac('sha256', secret).update(signingInput).digest('base64url');
    return `${signingInput}.${signature}`;
  }

  private verify(token: string, secret: string, expectedType: JwtTokenType): JwtPayload {
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new UnauthorizedException('Malformed token');
    }

    const [headerB64, payloadB64, signatureB64] = parts;
    let header: { alg?: unknown };
    try {
      header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
        alg?: unknown;
      };
    } catch {
      throw new UnauthorizedException('Invalid token header');
    }

    if (header.alg !== 'HS256') {
      throw new UnauthorizedException('Unsupported token algorithm');
    }

    const expectedSig = createHmac('sha256', secret)
      .update(`${headerB64}.${payloadB64}`)
      .digest();
    const providedSig = Buffer.from(signatureB64, 'base64url');
    if (expectedSig.length !== providedSig.length || !timingSafeEqual(expectedSig, providedSig)) {
      throw new UnauthorizedException('Invalid token signature');
    }

    let payload: JwtPayload;
    try {
      payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as JwtPayload;
    } catch {
      throw new UnauthorizedException('Invalid token payload');
    }

    const now = Math.floor(Date.now() / 1000);
    if (
      payload.typ !== expectedType ||
      typeof payload.sub !== 'string' ||
      typeof payload.exp !== 'number' ||
      payload.exp <= now
    ) {
      throw new UnauthorizedException('Token expired or invalid');
    }

    return payload;
  }
}
