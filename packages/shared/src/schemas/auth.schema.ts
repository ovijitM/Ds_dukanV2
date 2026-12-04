import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
});

export const verifyTotpSchema = z.object({
  preAuthToken: z.string().min(10),
  code: z.string().regex(/^\d{6}$/, 'TOTP code must be 6 digits'),
});

export const enableTotpSchema = z.object({
  secret: z.string().min(16).max(128),
  code: z.string().regex(/^\d{6}$/, 'TOTP code must be 6 digits'),
});

export type LoginDto = z.infer<typeof loginSchema>;
export type VerifyTotpDto = z.infer<typeof verifyTotpSchema>;
export type EnableTotpDto = z.infer<typeof enableTotpSchema>;
