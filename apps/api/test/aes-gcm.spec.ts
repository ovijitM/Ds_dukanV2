import { describe, expect, it } from 'vitest';
import { AesGcmService } from '../src/common/crypto/aes-gcm.service';
import { fromDecimal128, toDecimal128 } from '../src/common/db/decimal128.util';

describe('AesGcmService', () => {
  const keyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const otherKeyHex = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

  it('encrypts with unique 12-byte IVs and decrypts UTF-8, emoji, and empty strings losslessly', () => {
    const svc = new AesGcmService(keyHex);

    const c1 = svc.encrypt('bot_secret_token');
    const c2 = svc.encrypt('bot_secret_token');
    expect(c1).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]*$/);
    expect(c1).not.toBe(c2);
    expect(svc.decrypt(c1)).toBe('bot_secret_token');

    const unicode = '🎮 PUBG UC 60 — login:user@example.com';
    expect(svc.decrypt(svc.encrypt(unicode))).toBe(unicode);

    const empty = svc.encrypt('');
    expect(empty).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:$/);
    expect(svc.decrypt(empty)).toBe('');
  });

  it('rejects tampered ciphertext, tampered authTag, wrong key, malformed payloads, and bad keys', () => {
    const svc = new AesGcmService(keyHex);
    const other = new AesGcmService(otherKeyHex);
    const encrypted = svc.encrypt('sensitive-api-secret');
    const parts = encrypted.split(':');

    const tamperedCipher = `${parts[0]}:${parts[1]}:${parts[2]}:${parts[3].slice(0, -2)}ff`;
    const tamperedTag = `${parts[0]}:${parts[1]}:${parts[2].slice(0, -2)}ff:${parts[3]}`;

    expect(() => svc.decrypt(tamperedCipher)).toThrow();
    expect(() => svc.decrypt(tamperedTag)).toThrow();
    expect(() => other.decrypt(encrypted)).toThrow();
    expect(() => svc.decrypt('bad-payload')).toThrow();
    expect(() => new AesGcmService('short-key')).toThrow();
  });
});

describe('Decimal128 helpers', () => {
  it('round-trips USDT strings cleanly to 4 decimal places', () => {
    const dec = toDecimal128('19.99');
    expect(fromDecimal128(dec)).toBe('19.9900');
    expect(fromDecimal128(toDecimal128('0'))).toBe('0.0000');
    expect(fromDecimal128(null)).toBe('0.0000');
    expect(fromDecimal128(undefined)).toBe('0.0000');
  });
});
