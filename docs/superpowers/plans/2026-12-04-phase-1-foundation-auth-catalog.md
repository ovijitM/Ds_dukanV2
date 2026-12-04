# Phase 1: Foundation, Auth, RBAC, Settings & Catalog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the monorepo foundation, containerized MongoDB Replica Set (`rs0`) + Redis infrastructure, shared USDT/RBAC/Zod package, NestJS 11 backend (`auth`, `staff`, `audit`, `settings`, `catalog` + 24-line gaming taxonomy seeder), and Next.js 15 Admin Dashboard (`/login`, `/staff`, `/audit-logs`, `/settings`, `/catalog`) passing Verification Gate 1.

**Architecture:** `pnpm` + Turborepo monorepo with `@dsdukan/shared` (pure TypeScript enums, RBAC permission matrix, 4-decimal `decimal.js` USDT math, and Zod schemas), `@dsdukan/api` (NestJS 11 on Fastify with Mongoose 8 on MongoDB `rs0`, Redis 7+ sessions/rate-limiting, AES-256-GCM crypto, Argon2id + rotating `httpOnly` JWT cookies, and immutable audit logs), and `@dsdukan/admin` (Next.js 15 App Router proxying `/api/v1/*` server-side to Fastify for first-party cookies, styled with Tailwind CSS + `shadcn/ui`, TanStack Query v5, and TanStack Table v8).

**Tech Stack:** Node.js 24, `pnpm` 11, Turborepo, TypeScript 5 (`strict: true`), NestJS 11 (`@nestjs/platform-fastify`), Mongoose 8, MongoDB 7+ (`rs0`), Redis 7+ (`ioredis`), `decimal.js`, `argon2`, `otpauth`, `pino`, Next.js 15, Tailwind CSS, `shadcn/ui`, React Hook Form, Zod, TanStack Query v5, TanStack Table v8, Vitest.

**Spec:** [`Project Plan.md`](../../../Project%20Plan.md) · [`2026-12-04-master-roadmap.md`](./2026-12-04-master-roadmap.md)

## Global Constraints

- Node `>= 22`, `pnpm` workspaces + Turborepo, TypeScript `strict: true` across all packages.
- Single base currency `USDT`, stored as Mongoose `Schema.Types.Decimal128` and computed via `decimal.js` (`precision: 28`, `rounding: Decimal.ROUND_DOWN`, 4-decimal scale `0.0001`). Floating-point `number` math for money is strictly forbidden.
- MongoDB 7+ must run as Replica Set `rs0` so multi-document ACID transactions (`session.withTransaction`) succeed; `apps/api` verifies Replica Set support on startup (`ReplicaSetCheckService`).
- Sensitive values at rest use `AES-256-GCM` (`v1:<12-byte-iv-hex>:<16-byte-tag-hex>:<cipher-hex>`) keyed by 32-byte hex `DATA_ENCRYPTION_KEY`.
- Staff passwords use `argon2id`. Auth issues `15m` access JWT + `7d` rotating refresh token (SHA-256 hash stored in Redis) via `httpOnly; Secure (when NODE_ENV=production); SameSite=Lax` cookies, routed first-party through Next.js `/api/v1/[...path]`.
- Every Admin mutation appends an immutable record to `admin_audit_logs` (`staffId`, `staffEmail`, `action`, `module`, `targetId`, `beforeSnapshot`, `afterSnapshot`, `ipAddress`, `userAgent`).
- English-only v1 UI copy.

## Review Focus

1. **Malformed or invalid regex in `products.inputSchema[].validationRegex` (e.g., `"[unclosed"`)** -> Must be rejected at the Catalog API and Zod boundary with `400 Bad Request` before persistence so the Customer Bot never throws at runtime (pinned in Task 1 & Task 6).
2. **Sub-0.0001 precision, scientific notation, float drift, or negative package prices (e.g., `"1.99999"`, `"1e-5"`, `"-5.00"`)** -> Must be rejected by `@dsdukan/shared` `usdtAmountSchema` and computed via `decimal.js` without JS float drift (pinned in Task 1).
3. **Circular category hierarchy (`Category A -> parent B -> parent A` or `A -> A`)** -> Must be rejected by `CategoriesService.update` with `400 Bad Request` (`"Circular category hierarchy detected"`) (pinned in Task 6).
4. **Refresh-token replay or deactivated staff (`isActive: false`) continuing session access** -> Replaying a rotated refresh token revokes the session family and returns `401`; flipping `staff_users.isActive = false` immediately rejects access/refresh requests with `401`/`403` (pinned in Task 4).
5. **`maxQuantity > 1` mismatch on `AUTO_API` or `MANUAL_GROUP` products** -> Creating/updating a package with `maxQuantity > 1` for `AUTO_API`/`MANUAL_GROUP`, or switching a product from `AUTO_STOCK` to `AUTO_API`/`MANUAL_GROUP` while any child package has `maxQuantity > 1`, must fail with `400 Bad Request` (pinned in Task 6).

---

## File Structure

| Path | Responsibility |
| :--- | :--- |
| `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `.gitignore`, `.env.example` | Root monorepo scripts, workspace links, Turborepo pipeline, strict base TS config, and env template |
| `infra/docker-compose.yml`, `infra/docker-compose.prod.yml`, `infra/mongo-init-rs.js` | Local loopback-bound `rs0` + Redis dev stack and prod compose with pre-installed server Traefik labels |
| `packages/shared/src/enums.ts` | Canonical platform enums (`StaffRole`, `Permission`, `OrderStatus`, `ProductType`, `FulfillmentMode`, `DepositMethod`, `DepositStatus`, `DepositExceptionCode`, `TicketTopic`, `TicketStatus`, `InputFieldType`) |
| `packages/shared/src/rbac.ts` | `ROLE_PERMISSIONS` matrix across all 5 roles + `hasPermission()` |
| `packages/shared/src/usdt.ts` | Exact `decimal.js` 4-decimal USDT math (`parseUsdt`, `formatUsdt4`, `roundDownUsdt4`, `multiplyUsdt`) and strict string schemas (`usdtAmountSchema`, `positiveUsdtAmountSchema`, `signedUsdtAmountSchema`) |
| `packages/shared/src/schemas/*.ts` | Shared Zod DTO schemas for auth, staff, system settings, and catalog (including `RegExp` compile refinement) |
| `apps/api/src/common/crypto/aes-gcm.service.ts` | `AES-256-GCM` `encrypt`/`decrypt` with auth-tag verification |
| `apps/api/src/common/db/decimal128.util.ts`, `replica-set-check.service.ts` | Mongoose `Decimal128` serialization helpers + startup `rs0` transaction probe |
| `apps/api/src/common/redis/redis.module.ts` | Shared `ioredis` client provider + health ping |
| `apps/api/src/modules/health/health.controller.ts` | `GET /api/v1/health` probing MongoDB RS and Redis |
| `apps/api/src/modules/audit/*` | Immutable `admin_audit_logs` Mongoose schema, `AuditService`, `AuditController` |
| `apps/api/src/modules/staff/*` | `staff_users` schema (`email`, unique sparse `telegramUserId`, `Decimal128` `operatorAutoRefundCap`), `StaffService`, `StaffController` |
| `apps/api/src/modules/auth/*` | Argon2id login, Redis login brute-force rate limiter, rotating refresh cookies, optional TOTP 2FA, `JwtCookieAuthGuard`, `PermissionsGuard`, decorators |
| `apps/api/src/modules/settings/*` | `system_settings` singleton schema, `SettingsService`, `SettingsController`, and empty-DB `BootstrapService` |
| `apps/api/src/modules/catalog/*` | `categories`, `products`, `packages` schemas, cycle/mode/regex invariants, 24-line `CatalogSeedService`, and REST endpoints |
| `apps/api/test/helpers/mongo-test-env.ts` | Test harness managing `MongoMemoryReplSet` (`rs0`) + `Redis` mock/test container |
| `apps/admin/src/app/api/v1/[...path]/route.ts` | Server-side first-party cookie proxy forwarding `/api/v1/*` to `INTERNAL_API_URL` |
| `apps/admin/src/lib/api-client.ts`, `auth-context.tsx` | Typed fetch wrapper (auto-refresh on `401`) + `AuthProvider`, `useAuth()`, `usePermissions()` |
| `apps/admin/src/components/ui/*`, `layout/sidebar.tsx` | Reusable `shadcn/ui`-style Tailwind primitives + RBAC-gated navigation shell |
| `apps/admin/src/app/(auth)/login/page.tsx` | Staff sign-in + conditional 6-digit TOTP verification UI |
| `apps/admin/src/app/(dashboard)/{overview,staff,audit-logs,settings,catalog}/page.tsx` | Overview shell, Staff CRUD + 2FA setup, Audit Log diff drawer, System Settings form, and Catalog + Emoji + `inputSchema` Builder |

---

### Task 1: Monorepo Workspace & `@dsdukan/shared` Core

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `.gitignore`
- Create: `packages/shared/package.json`, `packages/shared/tsconfig.json`, `packages/shared/vitest.config.ts`
- Create: `packages/shared/src/enums.ts`, `packages/shared/src/rbac.ts`, `packages/shared/src/usdt.ts`
- Create: `packages/shared/src/schemas/auth.schema.ts`, `packages/shared/src/schemas/staff.schema.ts`, `packages/shared/src/schemas/settings.schema.ts`, `packages/shared/src/schemas/catalog.schema.ts`, `packages/shared/src/index.ts`
- Test: `packages/shared/test/usdt.spec.ts`, `packages/shared/test/rbac.spec.ts`, `packages/shared/test/catalog-schema.spec.ts`

**Interfaces:**
- Consumes: none (root package)
- Produces (`@dsdukan/shared`):
  - `StaffRole`, `Permission`, `UserStatus`, `ProductType`, `FulfillmentMode`, `OrderStatus`, `DepositMethod`, `DepositStatus`, `DepositExceptionCode`, `TicketTopic`, `TicketStatus`, `InputFieldType`
  - `ROLE_PERMISSIONS: Record<StaffRole, readonly Permission[]>`
  - `hasPermission(role: StaffRole, customPermissions: readonly string[] | undefined, required: Permission): boolean`
  - `parseUsdt(input: string): Decimal`, `formatUsdt4(value: string | Decimal): string`, `roundDownUsdt4(value: string | Decimal): string`, `multiplyUsdt(unitPrice: string, quantity: number): string`
  - `usdtAmountSchema`, `positiveUsdtAmountSchema`, `signedUsdtAmountSchema`
  - `loginSchema`, `verifyTotpSchema`, `enableTotpSchema`, `createStaffSchema`, `updateStaffSchema`, `updateSettingsSchema`, `inputSchemaFieldSchema`, `createCategorySchema`, `updateCategorySchema`, `createProductSchema`, `updateProductSchema`, `createPackageSchema`, `updatePackageSchema`

- [x] **Step 1: Scaffold monorepo root configs and `@dsdukan/shared` package manifest**

Create `package.json` (private, `packageManager: "pnpm@11.7.0"`, scripts `build`, `lint`, `typecheck`, `test` running `turbo run`), `pnpm-workspace.yaml` (`packages: ["apps/*", "packages/*"]`), `turbo.json` (tasks `build`, `lint`, `typecheck`, `test`), `tsconfig.base.json` (`strict: true`, `target: "ES2022"`, `moduleResolution: "bundler"`), `.gitignore`, and `packages/shared/{package.json,tsconfig.json,vitest.config.ts}` (with scripts `build`, `lint`, `typecheck`, `test`, runtime dependencies `decimal.js` and `zod`, and devDependencies `vitest`, `eslint`, and `typescript`).

- [x] **Step 2: Write failing tests for USDT precision (Review Focus #2), RBAC matrix, and Zod inputSchema regex validation (Review Focus #1)**

```ts
// packages/shared/test/usdt.spec.ts
import { describe, expect, it } from 'vitest';
import {
  formatUsdt4,
  multiplyUsdt,
  roundDownUsdt4,
  usdtAmountSchema,
} from '../src/usdt';

describe('USDT 4-decimal math & schema', () => {
  it('avoids JS float drift and rounds strictly downward at 4 decimals', () => {
    expect(roundDownUsdt4('0.1')).toBe('0.1000');
    expect(multiplyUsdt('0.1', 3)).toBe('0.3000');
    expect(roundDownUsdt4('12.34569')).toBe('12.3456');
    expect(formatUsdt4('99.5')).toBe('99.5000');
  });

  it('rejects >4 decimals, scientific notation, whitespace, and negative prices', () => {
    for (const invalid of ['1.99999', '1e-5', '-5.00', ' 1.00', 'abc', '']) {
      expect(usdtAmountSchema.safeParse(invalid).success).toBe(false);
    }
    expect(usdtAmountSchema.safeParse('0.0001').success).toBe(true);
    expect(usdtAmountSchema.safeParse('1500').success).toBe(true);
  });
});
```

```ts
// packages/shared/test/rbac.spec.ts
import { describe, expect, it } from 'vitest';
import { Permission, StaffRole } from '../src/enums';
import { hasPermission } from '../src/rbac';

describe('RBAC permission matrix', () => {
  it('grants SUPER_ADMIN settings:manage and staff:manage, while restricting MANAGER/FINANCE/OPERATOR/SUPPORT', () => {
    expect(hasPermission(StaffRole.SUPER_ADMIN, [], Permission.SETTINGS_MANAGE)).toBe(true);
    expect(hasPermission(StaffRole.MANAGER, [], Permission.CATALOG_MANAGE)).toBe(true);
    expect(hasPermission(StaffRole.MANAGER, [], Permission.SETTINGS_MANAGE)).toBe(false);
    expect(hasPermission(StaffRole.FINANCE, [], Permission.WALLET_ADJUST_BALANCE)).toBe(true);
    expect(hasPermission(StaffRole.FINANCE, [], Permission.CATALOG_MANAGE)).toBe(false);
    expect(hasPermission(StaffRole.OPERATOR, [], Permission.ORDERS_FULFILL_MANUAL)).toBe(true);
    expect(hasPermission(StaffRole.SUPPORT, [], Permission.SUPPORT_MANAGE)).toBe(true);
    expect(hasPermission(StaffRole.SUPPORT, [Permission.AUDIT_VIEW], Permission.AUDIT_VIEW)).toBe(true);
  });
});
```

```ts
// packages/shared/test/catalog-schema.spec.ts
import { describe, expect, it } from 'vitest';
import { InputFieldType } from '../src/enums';
import { inputSchemaFieldSchema } from '../src/schemas/catalog.schema';

describe('inputSchemaFieldSchema regex refinement', () => {
  it('rejects malformed regular expressions', () => {
    const res = inputSchemaFieldSchema.safeParse({
      key: 'player_id',
      label: 'Player ID',
      type: InputFieldType.TEXT,
      required: true,
      validationRegex: '[unclosed',
      isSensitive: false,
      stepOrder: 1,
    });
    expect(res.success).toBe(false);
  });
});
```

- [x] **Step 3: Run tests to verify they fail**

Run: `pnpm install && pnpm --filter @dsdukan/shared test`
Expected: FAIL with missing module errors for `../src/usdt`, `../src/rbac`, `../src/enums`, `../src/schemas/catalog.schema`.

- [x] **Step 4: Implement `enums.ts`, `rbac.ts`, `usdt.ts`, Zod schemas, and `index.ts`**

- Implement `packages/shared/src/enums.ts` matching all spec collections and status enums (`OrderStatus` includes `PARTIALLY_REFUNDED` and `REJECTED_NO_REFUND`, without generic `FAILED`).
- Implement `packages/shared/src/rbac.ts` matching the exact 5-role table in `Project Plan.md` Section 4.5 (including `SETTINGS_MANAGE` strictly for `SUPER_ADMIN`).
- Implement `packages/shared/src/usdt.ts` using `Decimal.clone({ precision: 28, rounding: Decimal.ROUND_DOWN })`, regex `/^\d+(\.\d{1,4})?$/` for `usdtAmountSchema`, `> 0` refinement for `positiveUsdtAmountSchema`, and `/^-?\d+(\.\d{1,4})?$/` for `signedUsdtAmountSchema`.
- Implement Zod schemas in `packages/shared/src/schemas/` (`inputSchemaFieldSchema` validating `validationRegex` inside `new RegExp(val)` with try/catch `superRefine`; `createProductSchema` / `updateProductSchema` validating unique `key`s in `inputSchema`).

- [x] **Step 5: Run tests & typecheck to verify pass**

Run: `pnpm --filter @dsdukan/shared typecheck && pnpm --filter @dsdukan/shared test`
Expected: PASS across `usdt.spec.ts`, `rbac.spec.ts`, and `catalog-schema.spec.ts`.

- [x] **Step 6: Commit**

```bash
git init && git add .gitignore package.json pnpm-workspace.yaml turbo.json tsconfig.base.json packages/shared
git commit -m "feat(shared): initialize monorepo and @dsdukan/shared core"
```

---

### Task 2: Local & Traefik Production Infrastructure (`rs0` + Redis + Traefik) & `apps/api` Core Foundation

**Files:**
- Create: `infra/docker-compose.yml`, `infra/docker-compose.prod.yml`, `infra/mongo-init-rs.js`, `.env.example`
- Create: `apps/api/package.json`, `apps/api/tsconfig.json`, `apps/api/nest-cli.json`, `apps/api/vitest.config.ts`
- Create: `apps/api/src/common/crypto/aes-gcm.service.ts`
- Create: `apps/api/src/common/db/decimal128.util.ts`, `apps/api/src/common/db/replica-set-check.service.ts`
- Create: `apps/api/src/common/redis/redis.module.ts`
- Create: `apps/api/src/modules/health/health.controller.ts`
- Create: `apps/api/src/app.module.ts`, `apps/api/src/main.ts`
- Create: `apps/api/test/helpers/mongo-test-env.ts`
- Test: `apps/api/test/aes-gcm.spec.ts`, `apps/api/test/health-rs.e2e-spec.ts`

**Interfaces:**
- Consumes: `@dsdukan/shared` (`parseUsdt`, `formatUsdt4`)
- Produces:
  - `AesGcmService`: `encrypt(plaintext: string): string`, `decrypt(payload: string): string`
  - `toDecimal128(value: string): Types.Decimal128`, `fromDecimal128(value: Types.Decimal128 | string | null | undefined): string`
  - `REDIS_CLIENT` token (`Redis` instance from `ioredis`)
  - `ReplicaSetCheckService.verifyReplicaSetSupport(): Promise<void>`
  - `GET /api/v1/health` -> `{ status: 'ok', mongoReplicaSet: string, redis: 'ok' }`

- [x] **Step 1: Create `infra/` files (`docker-compose.yml` loopback dev `rs0` + Redis, `docker-compose.prod.yml` with Traefik labels, `mongo-init-rs.js`) and `.env.example`**

Include env vars: `PORT`, `MONGODB_URI`, `REDIS_URL`, `DATA_ENCRYPTION_KEY` (64 hex chars), `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `COOKIE_SECURE`, `INITIAL_ADMIN_EMAIL`, `INITIAL_ADMIN_PASSWORD`, `BOT_MODE` (`polling`), `INTERNAL_API_URL`.

- [x] **Step 2: Scaffold `apps/api` package manifest & NestJS Fastify config**

Include scripts `build`, `lint`, `typecheck`, and `test`. Dependencies: `@nestjs/common`, `@nestjs/core`, `@nestjs/platform-fastify`, `@nestjs/config`, `@nestjs/mongoose`, `@fastify/cookie`, `mongoose`, `ioredis`, `nestjs-pino`, `pino`, `argon2`, `otpauth`, `jose` (or `@nestjs/jwt`), `@dsdukan/shared`. DevDeps: `mongodb-memory-server`, `vitest`, `@nestjs/testing`, `supertest` (or `app.inject` from Fastify), `eslint`.

- [x] **Step 3: Write failing tests for `AesGcmService`, `decimal128.util`, and `ReplicaSetCheckService` + `/api/v1/health`**

```ts
// apps/api/test/aes-gcm.spec.ts
import { describe, expect, it } from 'vitest';
import { AesGcmService } from '../src/common/crypto/aes-gcm.service';

describe('AesGcmService', () => {
  const keyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  it('encrypts with unique random IVs and decrypts back identically', () => {
    const svc = new AesGcmService(keyHex);
    const c1 = svc.encrypt('bot_secret_token');
    const c2 = svc.encrypt('bot_secret_token');
    expect(c1).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    expect(c1).not.toBe(c2);
    expect(svc.decrypt(c1)).toBe('bot_secret_token');
  });

  it('throws when ciphertext, authTag, or key is tampered with', () => {
    const svc = new AesGcmService(keyHex);
    const other = new AesGcmService('fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210');
    const encrypted = svc.encrypt('secret');
    const tampered = encrypted.slice(0, -2) + 'ff';
    expect(() => svc.decrypt(tampered)).toThrow();
    expect(() => other.decrypt(encrypted)).toThrow();
  });
});
```

```ts
// apps/api/test/health-rs.e2e-spec.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

describe('Health & Replica Set Probe', () => {
  let ctx: TestApiContext;

  beforeAll(async () => {
    ctx = await createTestApiApp();
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('returns 200 with active replica set and redis status on GET /api/v1/health', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('ok');
    expect(body.mongoReplicaSet).toBeTruthy();
    expect(body.redis).toBe('ok');
  });
});
```

- [x] **Step 4: Run tests to verify they fail**

Run: `pnpm --filter @dsdukan/api test`
Expected: FAIL because `AesGcmService` and test helper do not exist yet.

- [x] **Step 5: Implement `AesGcmService`, `decimal128.util.ts`, `ReplicaSetCheckService`, `RedisModule`, `HealthController`, `AppModule`, and `mongo-test-env.ts`**

- `AesGcmService`: validates 64-char hex key, uses Node `crypto` `aes-256-gcm`, 12-byte random IV, `v1:<iv>:<tag>:<cipher>` format.
- `decimal128.util.ts`: converts string USDT to `Types.Decimal128.fromString(formatUsdt4(value))` and back via `formatUsdt4(docDecimal.toString())`.
- `ReplicaSetCheckService` (`onModuleInit`): executes `connection.db.admin().command({ hello: 1 })` verifying `setName` exists and executes a dummy `session.withTransaction(async () => {})` probe (fail-fast error if MongoDB is standalone).
- `mongo-test-env.ts`: starts `MongoMemoryReplSet.create({ replSet: { count: 1 } })` (or uses `TEST_MONGODB_URI` if provided) plus an in-memory Redis shim (`ioredis-mock` or `TEST_REDIS_URL`) so tests run reproducibly without external network.

- [x] **Step 6: Run tests & verify pass**

Run: `pnpm --filter @dsdukan/api typecheck && pnpm --filter @dsdukan/api test`
Expected: PASS (`aes-gcm.spec.ts` and `health-rs.e2e-spec.ts` pass).

- [x] **Step 7: Commit**

```bash
git add infra .env.example apps/api
git commit -m "feat(api): add docker rs0 infra, AES-256-GCM, Decimal128 helpers, and health probe"
```

---

### Task 3: Append-Only `admin_audit_logs` & `staff_users` Domain Module

**Files:**
- Create: `apps/api/src/modules/audit/schemas/admin-audit-log.schema.ts`, `apps/api/src/modules/audit/audit.service.ts`, `apps/api/src/modules/audit/audit.controller.ts`, `apps/api/src/modules/audit/audit.module.ts`
- Create: `apps/api/src/modules/staff/schemas/staff-user.schema.ts`, `apps/api/src/modules/staff/staff.service.ts`, `apps/api/src/modules/staff/staff.controller.ts`, `apps/api/src/modules/staff/staff.module.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `apps/api/test/audit-staff.spec.ts`

**Interfaces:**
- Consumes: `AesGcmService`, `toDecimal128`, `fromDecimal128`, `@dsdukan/shared` (`StaffRole`, `Permission`, `createStaffSchema`, `updateStaffSchema`)
- Produces:
  - `AuditService.record(input: { staffId: string; staffEmail: string; action: string; module: string; targetId?: string; beforeSnapshot?: unknown; afterSnapshot?: unknown; ipAddress?: string; userAgent?: string }, session?: ClientSession): Promise<void>`
  - `AuditService.findAll(query: { module?: string; staffEmail?: string; from?: Date; to?: Date; page?: number; limit?: number })`
  - `StaffService`: `create(dto, actorMeta)`, `findAll()`, `findById(id)`, `findByEmail(email)`, `update(id, dto, actorMeta)`, `resetTotp(id, actorMeta)`, `toPublicStaff(doc)`

- [x] **Step 1: Write failing tests for `AuditService` and `StaffService`**

Test assertions:
- Creating a `StaffUser` hashes password with `argon2id`, converts `operatorAutoRefundCap` `"25.50"` -> `Decimal128` (`"25.5000"`), enforces unique `email` and sparse unique `telegramUserId`, strips `passwordHash` and `totpSecretEncrypted` in `toPublicStaff()`, and writes an `admin_audit_logs` record containing `afterSnapshot` (never including `passwordHash`).
- Updating `operatorAutoRefundCap` or `role` writes `beforeSnapshot` and `afterSnapshot` to `admin_audit_logs`.

- [x] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test -- audit-staff.spec.ts`
Expected: FAIL (`Cannot find module '../src/modules/staff/staff.service'`).

- [x] **Step 3: Implement `AuditModule` and `StaffModule`**

- `AdminAuditLog` schema with indexes `{ createdAt: -1 }`, `{ staffId: 1, createdAt: -1 }`, `{ module: 1, targetId: 1 }`.
- `StaffUser` schema with indexes `{ email: 1 }` (unique), `{ telegramUserId: 1 }` (unique sparse), `{ role: 1, isActive: 1 }`.
- Wire `AuditController` (`GET /api/v1/audit-logs`) and `StaffController` (`GET/POST/PATCH /api/v1/staff`, `POST /api/v1/staff/:id/reset-totp`) — permission decorators wired in Task 4.

- [x] **Step 4: Run tests to verify pass**

Run: `pnpm --filter @dsdukan/api test -- audit-staff.spec.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add apps/api/src/modules/audit apps/api/src/modules/staff apps/api/src/app.module.ts apps/api/test/audit-staff.spec.ts
git commit -m "feat(api): implement append-only audit logs and staff_users module"
```

---

### Task 4: Staff Authentication, Rotating Refresh Cookies, Login Rate Limit, TOTP 2FA & RBAC Guards

**Files:**
- Create: `apps/api/src/common/auth/current-staff.decorator.ts`, `apps/api/src/common/auth/require-permissions.decorator.ts`, `apps/api/src/common/auth/jwt-cookie-auth.guard.ts`, `apps/api/src/common/auth/permissions.guard.ts`
- Create: `apps/api/src/modules/auth/login-rate-limiter.service.ts`, `apps/api/src/modules/auth/auth.service.ts`, `apps/api/src/modules/auth/auth.controller.ts`, `apps/api/src/modules/auth/auth.module.ts`
- Modify: `apps/api/src/modules/audit/audit.controller.ts`, `apps/api/src/modules/staff/staff.controller.ts`, `apps/api/src/app.module.ts`
- Test: `apps/api/test/auth-rbac.e2e-spec.ts`

**Interfaces:**
- Consumes: `StaffService`, `AuditService`, `AesGcmService`, `REDIS_CLIENT`, `hasPermission`
- Produces:
  - `@RequirePermissions(...perms: Permission[])` & `PermissionsGuard`
  - `JwtCookieAuthGuard` & `@CurrentStaff()` (`{ staffId, email, role, permissions, ipAddress, userAgent }`)
  - Endpoints:
    - `POST /api/v1/auth/login` -> `{ requiresTotp: false, staff }` (sets `ds_access` + `ds_refresh` `httpOnly` cookies) OR `{ requiresTotp: true, preAuthToken }`
    - `POST /api/v1/auth/verify-totp` -> `{ staff }` + sets `ds_access` + `ds_refresh` cookies
    - `POST /api/v1/auth/refresh` -> rotates refresh token, sets new cookies
    - `POST /api/v1/auth/logout` -> revokes Redis refresh family, clears cookies
    - `GET /api/v1/auth/me` -> `{ staff }`
    - `POST /api/v1/auth/totp/setup` -> `{ secret, otpauthUrl }`
    - `POST /api/v1/auth/totp/enable` -> verifies 6-digit code, saves `totpSecretEncrypted`, sets `isTotpEnabled: true`

- [x] **Step 1: Write failing e2e tests covering Auth, TOTP, RBAC, Login Rate Limit, and Review Focus #4**

Test assertions in `apps/api/test/auth-rbac.e2e-spec.ts`:
1. Valid email+password sets `httpOnly`, `SameSite=Lax` `ds_access` and `ds_refresh` cookies and returns staff profile.
2. Refresh rotation issues new `ds_refresh`; **replaying the old `ds_refresh` token** invalidates the refresh family and returns `401` (Review Focus #4a).
3. Flipping `staff_users.isActive` to `false` causes immediate `401/403` on subsequent `GET /api/v1/auth/me` and `POST /api/v1/auth/refresh` calls using previously valid cookies (Review Focus #4b).
4. `SUPPORT` role receives `403` on `GET /api/v1/staff` (`Permission.STAFF_MANAGE`) and `GET /api/v1/audit-logs` (`Permission.AUDIT_VIEW`).
5. 5 consecutive invalid login attempts trigger `429 Too Many Requests` from Redis rate limiter.
6. Enabling TOTP 2FA requires `verify-totp` step on subsequent logins; `POST /api/v1/staff/:id/reset-totp` by `SUPER_ADMIN` disables 2FA and writes an audit record.

- [x] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test -- auth-rbac.e2e-spec.ts`
Expected: FAIL (`404` / missing `AuthModule`).

- [x] **Step 3: Implement `AuthModule`, Guards, Decorators, and wire `@RequirePermissions` on Staff & Audit controllers**

- Refresh tokens use a random `familyId` + `jti` stored as SHA-256 hash in Redis (`auth:refresh:<familyId>`) with 7d TTL; mismatch on `jti` deletes the family key (`replay detected`).
- `JwtCookieAuthGuard` verifies `ds_access` cookie JWT AND checks live `staff.isActive === true` via `StaffService.findById` (or short-lived Redis status cache invalidated on `StaffService.update`).
- `PermissionsGuard` merges `ROLE_PERMISSIONS[staff.role]` with `staff.customPermissions`.

- [x] **Step 4: Run tests to verify pass**

Run: `pnpm --filter @dsdukan/api test -- auth-rbac.e2e-spec.ts`
Expected: PASS across all 6 security/RBAC scenarios.

- [x] **Step 5: Commit**

```bash
git add apps/api/src/common/auth apps/api/src/modules/auth apps/api/src/modules/staff apps/api/src/modules/audit apps/api/src/app.module.ts apps/api/test/auth-rbac.e2e-spec.ts
git commit -m "feat(api): add Argon2id auth, rotating refresh cookies, TOTP 2FA, and RBAC guards"
```

---

### Task 5: `system_settings` Module (`SUPER_ADMIN` Live Config) & Empty-DB `BootstrapService`

**Files:**
- Create: `apps/api/src/modules/settings/schemas/system-settings.schema.ts`, `apps/api/src/modules/settings/settings.service.ts`, `apps/api/src/modules/settings/settings.controller.ts`, `apps/api/src/modules/settings/bootstrap.service.ts`, `apps/api/src/modules/settings/settings.module.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `apps/api/test/settings-bootstrap.e2e-spec.ts`

**Interfaces:**
- Consumes: `StaffService`, `AuditService`, `toDecimal128`, `fromDecimal128`, `@dsdukan/shared` (`Permission`, `updateSettingsSchema`)
- Produces:
  - `SettingsService.getSettings(): Promise<SystemSettingsView>` (`minDepositUsdt` formatted as 4-decimal string, `binanceNoteGraceMinutes: 120`, `depositLookbackHours: 24`, `manualSlaMinutes: 20`, `customerOtpReminderMinutes: 10`, `customerOtpTimeoutMinutes: 30`, `maxOpenTicketsPerUser: 3`, etc.)
  - `SettingsService.updateSettings(dto, actorMeta): Promise<SystemSettingsView>` (audited)
  - `GET /api/v1/settings`, `PATCH /api/v1/settings` (`@RequirePermissions(Permission.SETTINGS_MANAGE)`)
  - `BootstrapService.bootstrapIfEmpty(): Promise<void>` (`onApplicationBootstrap`)

- [ ] **Step 1: Write failing tests for empty-DB `BootstrapService` and `/api/v1/settings` RBAC**

Test assertions:
1. When `staff_users` is empty and `INITIAL_ADMIN_EMAIL`/`INITIAL_ADMIN_PASSWORD` are set, running `bootstrapIfEmpty()` twice creates **exactly 1** `SUPER_ADMIN` and 1 `system_settings` (`key: 'global'`, `minDepositUsdt: '1.0000'`, `binanceNoteGraceMinutes: 120`, `depositLookbackHours: 24`, `manualSlaMinutes: 20`, `maxOpenTicketsPerUser: 3`).
2. When a `MANAGER` calls `GET /api/v1/settings` or `PATCH /api/v1/settings`, API returns `403`.
3. When `SUPER_ADMIN` calls `PATCH /api/v1/settings` changing `minDepositUsdt` to `"2.5"` and `maintenanceMode: true`, response returns `"2.5000"` and an `admin_audit_logs` record is persisted.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test -- settings-bootstrap.e2e-spec.ts`
Expected: FAIL (`Cannot find module '../src/modules/settings/settings.service'`).

- [ ] **Step 3: Implement `SystemSettings` schema, `SettingsService`, `SettingsController`, and `BootstrapService`**

- [ ] **Step 4: Run tests to verify pass**

Run: `pnpm --filter @dsdukan/api test -- settings-bootstrap.e2e-spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/settings apps/api/src/app.module.ts apps/api/test/settings-bootstrap.e2e-spec.ts
git commit -m "feat(api): add system_settings module and empty-DB SUPER_ADMIN bootstrap"
```

---

### Task 6: `catalog` Backend Module (Categories, Products, Packages) & 24-Line Taxonomy Seeder

**Files:**
- Create: `apps/api/src/modules/catalog/schemas/category.schema.ts`, `apps/api/src/modules/catalog/schemas/product.schema.ts`, `apps/api/src/modules/catalog/schemas/package.schema.ts`
- Create: `apps/api/src/modules/catalog/categories.service.ts`, `apps/api/src/modules/catalog/products.service.ts`, `apps/api/src/modules/catalog/packages.service.ts`, `apps/api/src/modules/catalog/catalog-seed.service.ts`, `apps/api/src/modules/catalog/catalog.controller.ts`, `apps/api/src/modules/catalog/catalog.module.ts`, `apps/api/src/modules/catalog/seed.cli.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `apps/api/test/catalog.e2e-spec.ts`

**Interfaces:**
- Consumes: `AuditService`, `toDecimal128`, `fromDecimal128`, `@dsdukan/shared` (`Permission`, `ProductType`, `FulfillmentMode`, `createCategorySchema`, `updateCategorySchema`, `createProductSchema`, `updateProductSchema`, `createPackageSchema`, `updatePackageSchema`)
- Produces:
  - `GET/POST/PATCH/DELETE /api/v1/catalog/categories(/:id)`
  - `GET/POST/PATCH/DELETE /api/v1/catalog/products(/:id)`
  - `GET/POST/PATCH/DELETE /api/v1/catalog/packages(/:id)`
  - `POST /api/v1/catalog/seed` (idempotently seeds all 24 product lines from Section 4.1)
  - Read endpoints guarded by `Permission.DASHBOARD_VIEW`; mutations & seed guarded by `Permission.CATALOG_MANAGE` and recorded in `admin_audit_logs`.

- [ ] **Step 1: Write failing tests covering Catalog CRUD, Seed idempotency, and Review Focus #1, #3, #5**

Test assertions in `apps/api/test/catalog.e2e-spec.ts`:
1. **Review Focus #1:** `POST /api/v1/catalog/products` with `inputSchema: [{ key: 'uid', ..., validationRegex: '[unclosed' }]` returns `400 Bad Request`.
2. **Review Focus #3:** Setting `Category A` parent to `Category B` when `B.parentId === A._id` (or `A.parentId = A._id`) returns `400 Bad Request` (`"Circular category hierarchy detected"`).
3. **Review Focus #5:** Creating a package with `maxQuantity: 5` on an `AUTO_API` or `MANUAL_GROUP` product returns `400 Bad Request`; switching an `AUTO_STOCK` product with an existing `maxQuantity: 5` package to `MANUAL_GROUP` also returns `400 Bad Request`.
4. `Decimal128` precision: `price: "12.99"`, `costPrice: "11.5"` persist and serialize cleanly as `"12.9900"` and `"11.5000"`.
5. `POST /api/v1/catalog/seed` runs twice idempotently, producing at least the 24 distinct products from Section 4.1 (`PUBG Auto Top-up`, `Free Fire BD`, `Yalla Ludo Mail Login`, `iTunes`, `Xbox`, `PSN`, `Roblox`, `Razer`, etc.) without duplicating slugs.
6. Deleting a category that still has subcategories or products returns `409 Conflict` / `400 Bad Request`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test -- catalog.e2e-spec.ts`
Expected: FAIL (`Cannot find module '../src/modules/catalog/catalog.module'`).

- [ ] **Step 3: Implement Catalog schemas, services (with cycle/regex/maxQuantity guards), `CatalogSeedService`, and `CatalogController`**

- `CategoriesService.update`: walks ancestor `parentId` chain from target `parentId` upward; throws `BadRequestException('Circular category hierarchy detected')` if `id` is encountered.
- `ProductsService.create/update`: validates `inputSchema` regexes & checks child package `maxQuantity === 1` if switching `fulfillmentMode` to `AUTO_API` or `MANUAL_GROUP`.
- `PackagesService.create/update`: checks parent product `fulfillmentMode`; rejects `maxQuantity > 1` unless `fulfillmentMode === FulfillmentMode.AUTO_STOCK`.
- `CatalogSeedService.seedDefaultTaxonomy()`: upserts nested categories, all 24 product lines from `Project Plan.md` Section 4.1 with realistic `inputSchema`s and starter packages (`Decimal128`).

- [ ] **Step 4: Run tests to verify pass**

Run: `pnpm --filter @dsdukan/api test -- catalog.e2e-spec.ts`
Expected: PASS across all catalog invariants and 24-line seed idempotency.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/catalog apps/api/src/app.module.ts apps/api/test/catalog.e2e-spec.ts
git commit -m "feat(api): add catalog module, invariant guards, and 24-line gaming taxonomy seeder"
```

---

### Task 7: `apps/admin` Next.js 15 Foundation, First-Party `/api/v1/[...path]` Cookie Proxy & RBAC Shell

**Files:**
- Create: `apps/admin/package.json`, `apps/admin/next.config.ts`, `apps/admin/tsconfig.json`, `apps/admin/tailwind.config.ts`, `apps/admin/vitest.config.ts`, `apps/admin/src/app/layout.tsx`, `apps/admin/src/app/globals.css`
- Create: `apps/admin/src/app/api/v1/[...path]/route.ts`
- Create: `apps/admin/src/lib/api-client.ts`, `apps/admin/src/lib/auth-context.tsx`, `apps/admin/src/lib/nav-items.ts`
- Create: `apps/admin/src/components/ui/{button,card,input,badge,dialog,table,select,switch,textarea}.tsx`, `apps/admin/src/components/layout/sidebar.tsx`
- Create: `apps/admin/src/app/(auth)/login/page.tsx`, `apps/admin/src/app/(dashboard)/layout.tsx`, `apps/admin/src/app/(dashboard)/overview/page.tsx`
- Test: `apps/admin/test/proxy-route.spec.ts`, `apps/admin/test/rbac-sidebar.spec.tsx`

**Interfaces:**
- Consumes: `@dsdukan/shared` (`Permission`, `hasPermission`, `loginSchema`, `verifyTotpSchema`), backend `/api/v1/*` endpoints
- Produces:
  - `GET/POST/PATCH/PUT/DELETE /api/v1/[...path]` Route Handler forwarding `Cookie`, `Set-Cookie` (`getSetCookie()`), method, and body to `process.env.INTERNAL_API_URL`
  - `apiFetch<T>(path, init?)` in `src/lib/api-client.ts` (credentials `include`, single-flight refresh retry on `401`)
  - `AuthProvider`, `useAuth()`, `usePermissions()` (`can(perm: Permission): boolean`)

- [ ] **Step 1: Scaffold `apps/admin` (`next@15`, `@tanstack/react-query`, `@tanstack/react-table`, `react-hook-form`, `@hookform/resolvers`, `lucide-react`, Tailwind CSS, Vitest + `@testing-library/react`, with `build`, `lint`, `typecheck`, and `test` scripts)**

- [ ] **Step 2: Write failing tests for `/api/v1/[...path]` proxy cookie forwarding and RBAC sidebar filtering**

Test assertions:
- `proxy-route.spec.ts`: Calling `POST` on the route handler forwards `cookie` header and request JSON to `INTERNAL_API_URL` and preserves multiple `set-cookie` headers on the `NextResponse`.
- `rbac-sidebar.spec.tsx`: Rendering `Sidebar` for a `SUPPORT` user shows `Overview`, while hiding `Catalog`, `Staff`, `Audit Logs`, and `System Settings`; rendering for `SUPER_ADMIN` shows all of them.

- [ ] **Step 3: Run tests to verify they fail**

Run: `pnpm --filter @dsdukan/admin test`
Expected: FAIL (`Cannot find module '../src/app/api/v1/[...path]/route'`).

- [ ] **Step 4: Implement Proxy Route, `apiClient`, `AuthProvider`, UI Primitives, `(auth)/login/page.tsx`, and `(dashboard)/layout.tsx`**

- `(auth)/login/page.tsx`: Email/password login via `POST /api/v1/auth/login`; if `requiresTotp: true`, reveals 6-digit TOTP input submitting `POST /api/v1/auth/verify-totp`, then routes to `/overview`.
- `(dashboard)/layout.tsx`: Guards unauthenticated users back to `/login`, renders `Sidebar` filtered by `can(item.permission)`.

- [ ] **Step 5: Run tests & typecheck to verify pass**

Run: `pnpm --filter @dsdukan/admin typecheck && pnpm --filter @dsdukan/admin test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/admin
git commit -m "feat(admin): scaffold Next.js 15 dashboard, first-party cookie proxy, login, and RBAC shell"
```

---

### Task 8: `apps/admin` Staff (`/staff`), Audit Logs (`/audit-logs`), & System Settings (`/settings`) Screens

**Files:**
- Create: `apps/admin/src/app/(dashboard)/staff/page.tsx`, `apps/admin/src/components/staff/staff-dialog.tsx`, `apps/admin/src/components/staff/totp-setup-dialog.tsx`
- Create: `apps/admin/src/app/(dashboard)/audit-logs/page.tsx`, `apps/admin/src/components/audit/audit-diff-drawer.tsx`
- Create: `apps/admin/src/app/(dashboard)/settings/page.tsx`
- Test: `apps/admin/test/settings-staff-pages.spec.tsx`

**Interfaces:**
- Consumes: `apiFetch`, `usePermissions`, `@dsdukan/shared` (`Permission`, `StaffRole`, `createStaffSchema`, `updateStaffSchema`, `updateSettingsSchema`)
- Produces: Admin management UIs for `/staff` (`SUPER_ADMIN`), `/audit-logs` (`SUPER_ADMIN`), and `/settings` (`SUPER_ADMIN`).

- [ ] **Step 1: Write failing component tests for `/staff` and `/settings` RBAC & Zod validation**

Test assertions:
- Non-`SUPER_ADMIN` visiting `/settings` or `/staff` sees an explicit `"Access Denied"` notice without firing mutation requests.
- `/settings` form blocks invalid `minDepositUsdt: "-1"` via `updateSettingsSchema` and submits valid `"2.5000"` to `PATCH /api/v1/settings`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/admin test -- settings-staff-pages.spec.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `/staff`, `/audit-logs`, and `/settings` pages and modals/drawers**

- `/staff`: TanStack Table listing `name`, `email`, `role`, `telegramUserId`, `operatorAutoRefundCap` (`USDT`), `isTotpEnabled`, `isActive`; Create/Edit modal + `Reset 2FA` confirmation + self-service `Enable 2FA` QR/secret modal.
- `/audit-logs`: Filterable (`module`, `staffEmail`, date range) paginated table + side drawer comparing `beforeSnapshot` and `afterSnapshot`.
- `/settings`: Form backed by React Hook Form + `updateSettingsSchema` editing `maintenanceMode`, `maintenanceMessage`, `minDepositUsdt`, `binanceNoteGraceMinutes`, `depositLookbackHours`, `binancePayId`, `bybitUid`, `bep20ReceivingAddress`, `manualSlaMinutes`, `customerOtpReminderMinutes`, `customerOtpTimeoutMinutes`, `maxOpenTicketsPerUser`, `staffSupportGroupChatId`, and `opsAlertChatId`.

- [ ] **Step 4: Run tests to verify pass**

Run: `pnpm --filter @dsdukan/admin test -- settings-staff-pages.spec.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/admin/src
git commit -m "feat(admin): add staff management, audit logs viewer, and system settings pages"
```

---

### Task 9: `apps/admin` Catalog Manager (`/catalog`) & Phase 1 Verification Gate

**Files:**
- Create: `apps/admin/src/app/(dashboard)/catalog/page.tsx`
- Create: `apps/admin/src/components/catalog/category-modal.tsx`, `apps/admin/src/components/catalog/product-modal.tsx`, `apps/admin/src/components/catalog/input-schema-builder.tsx`, `apps/admin/src/components/catalog/package-modal.tsx`
- Test: `apps/admin/test/catalog-builder.spec.tsx`

**Interfaces:**
- Consumes: `apiFetch`, `usePermissions`, `@dsdukan/shared` (`Permission`, `ProductType`, `FulfillmentMode`, `InputFieldType`, `createCategorySchema`, `createProductSchema`, `createPackageSchema`)
- Produces: Complete `/catalog` management interface + full monorepo Phase 1 Verification Gate pass.

- [ ] **Step 1: Write failing tests for `InputSchemaBuilder` and `PackageModal` fulfillment mode locking**

Test assertions:
- Entering an invalid regex `"[bad"` into `InputSchemaBuilder` surfaces an inline validation error and prevents submission.
- When parent product has `fulfillmentMode: FulfillmentMode.MANUAL_GROUP`, `PackageModal` locks `maxQuantity` to `1` (disabled input).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/admin test -- catalog-builder.spec.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `/catalog` workspace, Emoji previewer, `InputSchemaBuilder`, and `PackageModal`**

- Left pane: Nested Category tree + New/Edit Category modal with `customEmojiId` + Unicode `fallbackEmoji` live preview badge + `"Seed 24-Product Taxonomy"` button.
- Center/Right pane: Product table & Product modal (`productType`, `fulfillmentMode`, `referralCommissionEnabled`, `apiProviderConfig.supportsNicknameCheck`, and `InputSchemaBuilder` allowing add/remove/reorder steps, `isSensitive` toggle, and live regex sample tester) + Package `USDT` `price` / `costPrice` / `regionLabel` / `maxQuantity` table & modal.

- [ ] **Step 4: Run catalog builder tests**

Run: `pnpm --filter @dsdukan/admin test -- catalog-builder.spec.tsx`
Expected: PASS.

- [ ] **Step 5: Run Full Phase 1 Verification Gate across all workspaces**

Run: `pnpm turbo run lint typecheck test build`
Expected: All `@dsdukan/shared`, `@dsdukan/api`, and `@dsdukan/admin` suites, type checks, lint checks, and production builds exit `0` with zero failures.

- [ ] **Step 6: Commit**

```bash
git add apps/admin
git commit -m "feat(admin): add catalog manager, emoji preview, dynamic inputSchema builder, and pass Gate 1"
```
