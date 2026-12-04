# Phase 2: Main Customer Bot, Wallet, 1% Referrals & Multi-Qty Stock Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Main Customer Telegram Bot (`BOT_MODE=polling|webhook`, Redis FSM, `<tg-emoji>` HTTP 400 fallback, pure-text HTML catalog browsing), `users` CRM & immutable referral attribution, `Decimal128` `wallet` immutable ledger & 1% referral commission/clawback engine, AES-256-GCM encrypted `stock` vault with `payloadHash` duplicate protection, multi-qty (`1..maxQuantity`) atomic `AUTO_STOCK` checkout + full/item-level partial refunds, per-bot rate-limited BullMQ notification queue (`worker.ts`), and Admin Dashboard pages (`/users`, `/stock`, `/orders`) passing Verification Gate 2.

**Architecture:** Extends the Phase 1 monorepo (`@dsdukan/shared`, `@dsdukan/api`, `@dsdukan/admin`) by adding `users`, `wallet`, `referrals`, `stock`, `orders`, `notifications`, and `bots/customer-bot` NestJS modules plus a standalone BullMQ worker entrypoint (`apps/api/src/worker.ts`). All financial debits/credits, multi-item stock claims, 1% referral commissions, and full/partial refund clawbacks run inside MongoDB `rs0` ACID transactions (`session.withTransaction`). The Main Customer Bot runs on `grammY` with an explicit Redis-backed session FSM (`RedisSessionStorage` on `REDIS_CLIENT`) so async cross-bot prompts (Phase 4 OTP relay) and mid-flow cancellations never hit conversation-replay hazards, and outbound Telegram notifications dispatch through dedicated per-bot OSS BullMQ queues (`tg-notify-<botId>`, `limiter: { max: 20, duration: 1000 }` `< 25 msg/sec`).

**Tech Stack:** Existing Phase 1 stack + `grammy`, `bullmq` (OSS per-bot rate-limited queues + standalone `worker.ts`), `ioredis` session adapter, Mongoose 8 `rs0` transactions, Vitest.

**Spec:** [`Project Plan.md`](../../../Project%20Plan.md) · [`2026-12-04-master-roadmap.md`](./2026-12-04-master-roadmap.md)

## Global Constraints

- Inherit all Phase 1 constraints (Node `>= 22`, `pnpm` workspaces, TypeScript `strict: true`, `USDT` only via `Decimal128` + `decimal.js` 4-decimal `ROUND_DOWN`, `AES-256-GCM` via `AesGcmService`, append-only `admin_audit_logs`, English-only v1 copy, never read/print/modify/stage `.env`, keep `ignoreEnvFile: process.env.NODE_ENV === 'test'`).
- **Wallet Ledger Invariant:** `wallet_transactions.amount` stores signed `Decimal128` (`+` for credits, `-` for debits) so `balanceAfter === addUsdt(balanceBefore, amount)` always holds; normal purchases strictly require `walletBalance >= totalAmount` and `user.status === 'ACTIVE'`; only `REFERRAL_CLAWBACK` and `ADMIN_DEBIT` may take `walletBalance < 0.0000`.
- **RBAC Continuity:** Preserve `ROLE_PERMISSIONS` from `Project Plan.md`; add `@RequireAnyPermission(...)` in `PermissionsGuard` and `canAny(...)` in `apps/admin` so `FINANCE` (`wallet:adjust_balance`) can view `/users` and user ledgers to perform adjustments without gaining `users:restrict`, while `MANAGER`/`SUPPORT` (`users:view`, `users:restrict`) cannot adjust balances.
- **Pure-Text HTML Bot & `<tg-emoji>` Safety:** Storefront browsing uses pure HTML text + `<tg-emoji>` cards (no product images in v1), standard Unicode `fallbackEmoji` on inline keyboard buttons, and automatic HTTP `400` `<tg-emoji>` strip-and-retry once.
- **Per-Bot Rate Limit:** Outbound Telegram dispatches use dedicated per-bot BullMQ queues (`tg-notify-<botId>`) limited to `20 msg/sec` (`< 25 msg/sec`), honoring Telegram HTTP `429` `retry_after` and completing cleanly on non-retryable `403`.
- **Test Environment Discipline:** Pure unit tests, `build`, `typecheck`, `lint`, and `@dsdukan/admin` tests run offline; `@dsdukan/api` `MongoMemoryReplSet` e2e tests run against cached `mongod-arm64-darwin-7.0.14` + `ioredis-mock` + deterministic mock Telegram API transformer + in-memory notification transport (zero live Telegram/Redis network calls).

## Review Focus

1. **Concurrent multi-qty stock overselling (`2+` buyers requesting overlapping quantities when `available < sum(requested)`)** -> Single MongoDB ACID transaction guarantees zero double-allocated `stock_items._id`, clean `409 INSUFFICIENT_STOCK` abort with zero wallet debit for the losing buyer, and synced `packages.stockCountCached` (pinned in **Task 5**).
2. **Self-referral, circular referral chain, or retroactive `/start ref_<CODE>` on an already-registered user** -> `referredBy` is set strictly once on initial registration; self-referral, unknown codes, and repeat `/start ref_...` invocations are silently ignored and `referralStats.totalReferred` never double-increments (pinned in **Task 2** & **Task 7**).
3. **Referral farming via post-completion refund (including referrer who already spent their 1% commission, plus tiny orders where `roundDownUsdt4(amount * 0.01) === '0.0000'`)** -> Clawback drives referrer `walletBalance` negative cleanly (`REFERRAL_CLAWBACK` with unique `idempotencyKey`), subsequent credits settle negative balance first, and `0.0000` commissions/clawbacks skip zero-amount ledger entries (pinned in **Task 3** & **Task 5**).
4. **Double-click / duplicate checkout or stock upload submission (`orders.idempotencyKey`, `wallet_transactions.idempotencyKey`, `stock_items.payloadHash`)** -> Duplicate checkout returns the original order with zero second wallet debit or second stock claim; duplicate stock payloads are rejected/skipped before insert without corrupting counts (pinned in **Task 3**, **Task 4**, & **Task 5**).
5. **Telegram HTTP `400` on invalid/unauthorized `<tg-emoji>` tag, `RESTRICTED`/`BLOCKED` user attempting purchase, or `maintenanceMode` enabled** -> Outbound HTML sender strips `<tg-emoji>` to inner `fallbackEmoji` and retries once; `RESTRICTED`/`BLOCKED` users and `maintenanceMode === true` abort checkout before any wallet debit or stock claim (pinned in **Task 5**, **Task 6**, & **Task 7**).

---

## File Structure

| Path | Responsibility |
| :--- | :--- |
| `packages/shared/src/usdt.ts`, `index.ts`, `schemas/{users,wallet,stock,orders}.schema.ts` | Exact `addUsdt`, `subUsdt`, `compareUsdt`, `computeReferralCommission1Pct` helpers + Zod DTOs for users CRM, admin wallet adjustments, stock bulk upload/status, order checkout, full/partial refunds, and no-refund reject |
| `apps/api/src/common/auth/require-permissions.decorator.ts`, `permissions.guard.ts` | Add `@RequireAnyPermission(...)` OR-semantics metadata alongside existing ALL-semantics `@RequirePermissions(...)` |
| `apps/api/src/modules/users/*` | `users` schema (`telegramId`, `referralCode`, immutable `referredBy`, `walletBalance`, `referralStats`, `status`), idempotent `/start` registration, CRM search/status API |
| `apps/api/src/modules/wallet/*` | `wallet_transactions` immutable ledger schema (signed `amount`, unique `idempotencyKey`), ACID purchase debit / credit / negative-capable admin or clawback debits, admin adjustment API |
| `apps/api/src/modules/referrals/*` | Stateless ACID 1% referral commission (`ref_comm:<orderId>`) & full/partial refund clawback (`ref_clawback:<orderId>:<seq>`) service |
| `apps/api/src/modules/catalog/packages.service.ts`, `catalog.module.ts` | Expose `setStockCountCached` and `findDocById` helpers + export `MongooseModule` for transactional stock sync |
| `apps/api/src/modules/stock/*` | `stock_items` schema (`AES-256-GCM` `payloadEncrypted`, unique SHA-256 `payloadHash`, sparse `orderId`), bulk parser/previewer, secret reveal audit, FIFO ACID claim & refund restock/invalidate |
| `apps/api/src/modules/orders/*` | `orders` schema (8 spec indexes), multi-qty `AUTO_STOCK` ACID checkout, full & item-level partial refund (`INVALID` default), operator cap enforcement, `REJECTED_NO_REFUND` guard |
| `apps/api/src/modules/notifications/*`, `apps/api/src/worker.ts`, `worker.module.ts` | Safe `<tg-emoji>` HTTP 400 strip-and-retry wrapper, English copy dictionary, per-bot rate-limited BullMQ queues (`tg-notify-<botId>`), in-memory test transport, and standalone worker entrypoint |
| `apps/api/src/modules/bots/customer-bot/*` | `grammY` Main Customer Bot (`BOT_MODE=polling|webhook`), Redis session FSM, `/webhooks/telegram/customer` secret guard, pure-text HTML browse, dynamic `inputSchema` checkout, My Orders, Wallet & Referrals |
| `apps/admin/src/lib/{auth-context,nav-items}.tsx`, `components/layout/sidebar.tsx` | Add `canAny(...)` hook helper and mount `/users`, `/stock`, and `/orders` navigation routes |
| `apps/admin/src/app/(dashboard)/{users,stock,orders}/page.tsx`, `components/{users,stock,orders}/*` | User CRM + Balance Adjustment modal, Stock Vault bulk upload/preview + gated reveal, Order detail drawer + Full/Partial Item Refund + Reject Without Refund modals |

---

### Task 1: `@dsdukan/shared` Phase 2 USDT Arithmetic, 1% Referral Math & Zod DTO Schemas

**Files:**
- Modify: `packages/shared/src/usdt.ts`
- Modify: `packages/shared/src/index.ts`
- Create: `packages/shared/src/schemas/users.schema.ts`
- Create: `packages/shared/src/schemas/wallet.schema.ts`
- Create: `packages/shared/src/schemas/stock.schema.ts`
- Create: `packages/shared/src/schemas/orders.schema.ts`
- Test: `packages/shared/test/usdt.spec.ts`, `packages/shared/test/phase2-schemas.spec.ts`

**Interfaces:**
- Consumes (`@dsdukan/shared` Phase 1): `UserStatus`, `StockItemStatus`, `OrderStatus`, `FulfillmentMode` (`enums.ts`); `parseUsdt`, `roundDownUsdt4`, `usdtAmountSchema`, `positiveUsdtAmountSchema` (`usdt.ts`)
- Produces (`@dsdukan/shared`):
  - `addUsdt(a: string, b: string): string`
  - `subUsdt(a: string, b: string): string`
  - `compareUsdt(a: string, b: string): -1 | 0 | 1`
  - `computeReferralCommission1Pct(amount: string): string`
  - `updateUserStatusSchema` / `UpdateUserStatusDto`
  - `adminWalletAdjustmentSchema` / `AdminWalletAdjustmentDto`
  - `bulkUploadStockSchema` / `BulkUploadStockDto`, `updateStockStatusSchema` / `UpdateStockStatusDto`
  - `createOrderCheckoutSchema` / `CreateOrderCheckoutDto`, `refundOrderSchema` / `RefundOrderDto`, `rejectOrderNoRefundSchema` / `RejectOrderNoRefundDto`

- [x] **Step 1: Write failing tests for Phase 2 USDT helpers and domain Zod schemas**

```ts
// Append to packages/shared/test/usdt.spec.ts
import { addUsdt, compareUsdt, computeReferralCommission1Pct, subUsdt } from '../src/usdt';

it('performs signed USDT addition, subtraction, comparison, and 1% commission rounding', () => {
  expect(addUsdt('10.1234', '0.0006')).toBe('10.1240');
  expect(addUsdt('-0.2000', '1.0000')).toBe('0.8000');
  expect(subUsdt('0.2000', '0.4500')).toBe('-0.2500');
  expect(compareUsdt('1.0000', '0.9999')).toBe(1);
  expect(compareUsdt('-0.2000', '0.0000')).toBe(-1);
  expect(compareUsdt('2.5', '2.5000')).toBe(0);
  expect(computeReferralCommission1Pct('20.0000')).toBe('0.2000');
  expect(computeReferralCommission1Pct('1.9999')).toBe('0.0199');
  expect(computeReferralCommission1Pct('0.0099')).toBe('0.0000');
});
```

```ts
// packages/shared/test/phase2-schemas.spec.ts
import { describe, expect, it } from 'vitest';
import {
  StockItemStatus,
  UserStatus,
  adminWalletAdjustmentSchema,
  bulkUploadStockSchema,
  createOrderCheckoutSchema,
  refundOrderSchema,
  rejectOrderNoRefundSchema,
  updateStockStatusSchema,
  updateUserStatusSchema,
} from '../src';

const VALID_ID = '507f1f77bcf86cd799439011';

describe('Phase 2 shared schemas', () => {
  it('requires non-empty restrictionReason when status is RESTRICTED or BLOCKED', () => {
    expect(updateUserStatusSchema.safeParse({ status: UserStatus.ACTIVE }).success).toBe(true);
    expect(updateUserStatusSchema.safeParse({ status: UserStatus.RESTRICTED }).success).toBe(false);
    expect(
      updateUserStatusSchema.safeParse({
        status: UserStatus.BLOCKED,
        restrictionReason: 'Chargeback abuse',
      }).success,
    ).toBe(true);
  });

  it('validates admin wallet adjustments, stock bulk upload/status, checkout, refund, and reject schemas', () => {
    expect(
      adminWalletAdjustmentSchema.safeParse({
        userId: VALID_ID,
        direction: 'CREDIT',
        amount: '15.5000',
        note: 'Test balance deposit',
        idempotencyKey: 'adm-adj-000001',
      }).success,
    ).toBe(true);
    expect(
      adminWalletAdjustmentSchema.safeParse({
        userId: VALID_ID,
        direction: 'DEBIT',
        amount: '0.0000',
        note: 'Zero disallowed',
        idempotencyKey: 'adm-adj-000002',
      }).success,
    ).toBe(false);
    expect(bulkUploadStockSchema.safeParse({ packageId: VALID_ID }).success).toBe(false);
    expect(
      updateStockStatusSchema.safeParse({ status: StockItemStatus.SOLD }).success,
    ).toBe(false);
    expect(
      createOrderCheckoutSchema.safeParse({
        packageId: VALID_ID,
        quantity: 2,
        idempotencyKey: 'ord-key-123456',
      }).success,
    ).toBe(true);
    expect(
      refundOrderSchema.safeParse({ mode: 'PARTIAL_ITEMS', reason: 'Missing stock' }).success,
    ).toBe(false);
    const partial = refundOrderSchema.parse({
      mode: 'PARTIAL_ITEMS',
      stockItemIds: [VALID_ID],
      reason: 'Used code reported invalid',
    });
    expect(partial.restockItems).toBe(false);
    expect(rejectOrderNoRefundSchema.safeParse({ reason: 'ok' }).success).toBe(false);
  });
});
```

- [x] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @dsdukan/shared test`
Expected: FAIL (`addUsdt` and schema imports undefined).

- [x] **Step 3: Implement USDT functions and Phase 2 schemas, then export from `@dsdukan/shared`**

Implement in `packages/shared/src/usdt.ts`:
- `addUsdt(a, b)`: `roundDownUsdt4(parseUsdt(a).plus(parseUsdt(b)))`
- `subUsdt(a, b)`: `roundDownUsdt4(parseUsdt(a).minus(parseUsdt(b)))`
- `compareUsdt(a, b)`: returns `-1 | 0 | 1` via `parseUsdt(a).comparedTo(parseUsdt(b))`
- `computeReferralCommission1Pct(amount)`: `roundDownUsdt4(parseUsdt(amount).mul('0.01'))` (rejects negative input if `< 0`).

Create schemas using `objectIdRegex = /^[a-fA-F0-9]{24}$/`:
- `packages/shared/src/schemas/users.schema.ts`: `updateUserStatusSchema` (`status: z.nativeEnum(UserStatus)`, `restrictionReason?: string | null` max 500 — `superRefine` enforces trimmed length `>= 3` when `RESTRICTED` or `BLOCKED`).
- `packages/shared/src/schemas/wallet.schema.ts`: `adminWalletAdjustmentSchema` (`userId` ObjectId, `direction: z.enum(['CREDIT', 'DEBIT'])`, `amount: positiveUsdtAmountSchema`, `note` trim 3..500, `idempotencyKey` trim 8..128).
- `packages/shared/src/schemas/stock.schema.ts`: `bulkUploadStockSchema` (`packageId` ObjectId, `rawText` optional max 200_000, `items` optional array max 2000 — `superRefine` requires at least one non-empty normalized line/entry), `updateStockStatusSchema` (`status: z.enum([StockItemStatus.AVAILABLE, StockItemStatus.INVALID])`, `reason` trim 1..300 optional).
- `packages/shared/src/schemas/orders.schema.ts`: `createOrderCheckoutSchema` (`packageId` ObjectId, `quantity` int 1..100, `idempotencyKey` trim 8..128, `customerInputs` `z.record(z.string(), z.string()).default({})`), `refundOrderSchema` (`mode: z.enum(['FULL', 'PARTIAL_ITEMS'])`, `stockItemIds?: string[]` ObjectIds required non-empty when `PARTIAL_ITEMS`, `restockItems: z.boolean().default(false)`, `reason` trim 3..500), `rejectOrderNoRefundSchema` (`reason` trim 5..500).
Re-export all 4 schema files from `packages/shared/src/index.ts`.

- [x] **Step 4: Build, typecheck, lint, and run `@dsdukan/shared` tests**

Run: `pnpm --filter @dsdukan/shared build && pnpm --filter @dsdukan/shared typecheck && pnpm --filter @dsdukan/shared lint && pnpm --filter @dsdukan/shared test`
Expected: PASS (0 errors; all shared test specs green).

- [x] **Step 5: Commit**

```bash
git add packages/shared
git commit -m "feat(shared): add phase 2 usdt arithmetic, referral math, and domain schemas"
```

---

### Task 2: Customer `users` Module, Immutable Referral Attribution & `@RequireAnyPermission`

**Files:**
- Modify: `apps/api/src/common/auth/require-permissions.decorator.ts`
- Modify: `apps/api/src/common/auth/permissions.guard.ts`
- Modify: `apps/api/src/app.module.ts`
- Create: `apps/api/src/modules/users/schemas/user.schema.ts`
- Create: `apps/api/src/modules/users/users.service.ts`
- Create: `apps/api/src/modules/users/users.controller.ts`
- Create: `apps/api/src/modules/users/users.module.ts`
- Test: `apps/api/test/users.e2e.spec.ts`

**Interfaces:**
- Consumes: `AuditService`, `JwtCookieAuthGuard`, `PermissionsGuard`, `toDecimal128`, `fromDecimal128`, `UserStatus`, `Permission`, `updateUserStatusSchema`
- Produces:
  - `ANY_PERMISSIONS_KEY`, `@RequireAnyPermission(...permissions: Permission[])`
  - `User`, `UserDocument`, `UserSchema` (indexes: `{ telegramId: 1 }` unique, `{ referralCode: 1 }` unique, `{ referredBy: 1 }`, `{ status: 1, createdAt: -1 }`)
  - `TelegramUserProfile`, `UserView`, `UserDetailView`, `UsersPageResult`
  - `UsersService`:
    - `registerOrLoad(profile: TelegramUserProfile, referralCode?: string): Promise<{ user: UserView; isNew: boolean; referralApplied: boolean }>`
    - `findAll(query: { search?: string; status?: UserStatus; negativeBalanceOnly?: boolean; page?: number; limit?: number }): Promise<UsersPageResult>`
    - `findById(id: string): Promise<UserDetailView>`
    - `findByTelegramId(telegramId: string): Promise<UserView | null>`
    - `updateStatus(id: string, dto: UpdateUserStatusDto, actor: AuditActorMeta): Promise<UserView>`
  - REST (`@UseGuards(JwtCookieAuthGuard, PermissionsGuard)`):
    - `GET /api/v1/users` & `GET /api/v1/users/:id` (`@RequireAnyPermission(Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE)`)
    - `PATCH /api/v1/users/:id/status` (`@RequirePermissions(Permission.USERS_RESTRICT)`)

- [x] **Step 1: Write failing e2e tests covering registration, immutable referrals (Review Focus #2), and CRM RBAC**

Write `apps/api/test/users.e2e.spec.ts` using `createTestApiApp()`:
- Test `registerOrLoad({ telegramId: '1001', username: 'alice', firstName: 'Alice' })` creates `walletBalance: '0.0000'`, unique `referralCode`, `status: UserStatus.ACTIVE`, and `referralStats: { totalReferred: 0, totalEarned: '0.0000' }`.
- Test referral attribution: `registerOrLoad({ telegramId: '1002', username: 'bob' }, alice.referralCode)` sets `referredBy: alice.id` and atomically increments Alice's `referralStats.totalReferred` to `1`.
- **Review Focus #2 tests:**
  - Repeat call `registerOrLoad({ telegramId: '1002' }, charlie.referralCode)` preserves `referredBy === alice.id`, returns `isNew: false, referralApplied: false`, and leaves Charlie's `totalReferred === 0`.
  - Self-referral or nonexistent code (`registerOrLoad({ telegramId: '1003' }, 'REF_DOES_NOT_EXIST')`, and attempting to set `referredBy` to own code) sets `referredBy: null`.
- Test Admin REST RBAC & audit: `FINANCE` staff receives `200` on `GET /api/v1/users` and `GET /api/v1/users/:id`, and `403` on `PATCH /api/v1/users/:id/status`; `SUPPORT` receives `200` on `PATCH /api/v1/users/:id/status` (`RESTRICTED` + `restrictionReason`), writing `USER_STATUS_UPDATED` in `AuditService`.

- [x] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @dsdukan/api test -- test/users.e2e.spec.ts`
Expected: FAIL (`UsersModule` not defined).

- [x] **Step 3: Implement `@RequireAnyPermission`, `User` schema, `UsersService`, and `UsersController`**

- In `require-permissions.decorator.ts` & `permissions.guard.ts`: export `ANY_PERMISSIONS_KEY = 'required_any_permissions'` and `RequireAnyPermission`; fail with `ForbiddenException` if `requiredAll` fails (`!every`) OR (`requiredAny?.length && !requiredAny.some(...)`).
- In `user.schema.ts`: match `Project Plan.md` Section 3.2 (`referralStats: { totalReferred: Number (default 0), totalEarned: Decimal128 (default 0.0000) }`, `restrictionReason: String | null`, `lastActiveAt: Date`).
- In `users.service.ts`: `registerOrLoad` validates incoming `referralCode` case-insensitively, ensures `referrer.telegramId !== profile.telegramId`, uses `session.withTransaction` to insert the new user and `$inc: { 'referralStats.totalReferred': 1 }` on referrer cleanly, catching `E11000` on concurrent `/start` for the same `telegramId` by loading the existing doc.
- Register `UsersModule` (exporting `MongooseModule` + `UsersService`) and import into `AppModule`.

- [x] **Step 4: Run `users.e2e.spec.ts` to verify pass**

Run: `pnpm --filter @dsdukan/api test -- test/users.e2e.spec.ts` (`BypassSandbox: true` if sandbox blocks `MongoMemoryReplSet` localhost TCP)
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add apps/api/src/common/auth apps/api/src/modules/users apps/api/src/app.module.ts apps/api/test/users.e2e.spec.ts
git commit -m "feat(api): add customer users module, immutable referrals, and any-permission guard"
```

---

### Task 3: `wallet` Immutable Ledger, ACID Balance Ops & `referrals` 1% Commission / Clawback Engine

**Files:**
- Create: `apps/api/src/modules/wallet/schemas/wallet-transaction.schema.ts`
- Create: `apps/api/src/modules/wallet/wallet.service.ts`
- Create: `apps/api/src/modules/wallet/wallet.controller.ts`
- Create: `apps/api/src/modules/wallet/wallet.module.ts`
- Create: `apps/api/src/modules/referrals/referrals.service.ts`
- Create: `apps/api/src/modules/referrals/referrals.module.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `apps/api/test/wallet-referrals.e2e.spec.ts`

**Interfaces:**
- Consumes: `UsersModule` (`User`), `AuditService`, `addUsdt`, `subUsdt`, `compareUsdt`, `computeReferralCommission1Pct`, `toDecimal128`, `fromDecimal128`, `WalletTxType`, `WalletReferenceType`, `UserStatus`, `adminWalletAdjustmentSchema`
- Produces:
  - `WalletTransaction`, `WalletTransactionDocument`, `WalletTransactionSchema` (indexes: `{ txCode: 1 }` unique, `{ idempotencyKey: 1 }` unique, `{ userId: 1, createdAt: -1 }`, `{ type: 1, createdAt: -1 }`)
  - `WalletTxView`, `WalletTxPageResult`
  - `WalletService`:
    - `debitForPurchase(params: { userId: string; amount: string; referenceId: string; idempotencyKey: string; note: string; allowNonActiveBypass?: false }, session: ClientSession): Promise<{ tx: WalletTxView; balanceAfter: string }>`
    - `credit(params: { userId: string; type: WalletTxType.DEPOSIT | WalletTxType.REFUND_CREDIT | WalletTxType.REFERRAL_COMMISSION | WalletTxType.ADMIN_CREDIT; amount: string; referenceType: WalletReferenceType; referenceId: string; idempotencyKey: string; note: string; performedByStaffId?: string; incrementReferralEarned?: boolean }, session: ClientSession): Promise<{ tx: WalletTxView; balanceAfter: string }>`
    - `debitAllowNegative(params: { userId: string; type: WalletTxType.REFERRAL_CLAWBACK | WalletTxType.ADMIN_DEBIT; amount: string; referenceType: WalletReferenceType; referenceId: string; idempotencyKey: string; note: string; performedByStaffId?: string }, session: ClientSession): Promise<{ tx: WalletTxView; balanceAfter: string }>`
    - `adminAdjust(dto: AdminWalletAdjustmentDto, actor: AuditActorMeta): Promise<{ userBalance: string; transaction: WalletTxView }>`
    - `listUserTransactions(userId: string, query: { page?: number; limit?: number; type?: WalletTxType }): Promise<WalletTxPageResult>`
  - `ReferralsService`:
    - `creditCommissionForCompletedOrder(input: { orderId: string; buyerUserId: string; orderTotalAmount: string; referralCommissionEnabled: boolean }, session: ClientSession): Promise<{ commissionAmount: string; referrerId: string | null }>`
    - `clawbackForRefundedOrder(input: { orderId: string; buyerUserId: string; refundAmount: string; refundSeq: string; alreadyPaid: boolean }, session: ClientSession): Promise<{ clawbackAmount: string; referrerId: string | null }>`
  - REST (`@UseGuards(JwtCookieAuthGuard, PermissionsGuard)`):
    - `POST /api/v1/wallet/adjustments` (`@RequirePermissions(Permission.WALLET_ADJUST_BALANCE)`)
    - `GET /api/v1/wallet/users/:userId/transactions` (`@RequireAnyPermission(Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE)`)

- [x] **Step 1: Write failing tests for ledger invariants, negative-balance clawbacks (Review Focus #3), and idempotency (Review Focus #4)**

Write `apps/api/test/wallet-referrals.e2e.spec.ts`:
- `FINANCE` posts `ADMIN_CREDIT` `25.0000` -> `walletBalance === '25.0000'`, ledger stores `balanceBefore: '0.0000'`, `amount: '25.0000'`, `balanceAfter: '25.0000'`, `WALLET_ADJUSTED` audit record exists; `MANAGER` receives `403`.
- **Review Focus #4:** Re-posting exact same `idempotencyKey` returns existing transaction cleanly with zero double credit.
- `debitForPurchase` fails (`BadRequestException` / insufficient funds) when `walletBalance < amount` or when user status is `RESTRICTED` / `BLOCKED`.
- `ReferralsService.creditCommissionForCompletedOrder` (`20.0000` -> `0.2000`) updates referrer `walletBalance` and `referralStats.totalEarned`; `referralCommissionEnabled: false` skips ledger write.
- **Review Focus #3:** Referrer spends `'0.2000'` (`balance === '0.0000'`), then `clawbackForRefundedOrder` (`refundAmount: '20.0000'`, `alreadyPaid: true`, `refundSeq: '1'`) succeeds and sets referrer `walletBalance === '-0.2000'` (`REFERRAL_CLAWBACK`, ledger `amount === '-0.2000'`). Next `ADMIN_CREDIT` of `'1.0000'` settles negative balance cleanly to `'0.8000'`. Tiny order `orderTotalAmount: '0.0050'` produces `0.0000` commission and writes zero ledger documents.

- [x] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @dsdukan/api test -- test/wallet-referrals.e2e.spec.ts`
Expected: FAIL (`WalletModule` / `ReferralsModule` missing).

- [x] **Step 3: Implement `wallet` and `referrals` modules and wire into `AppModule`**

Key implementation rules:
- Check `walletTxModel.findOne({ idempotencyKey }).session(session)` at the start of every ledger mutation inside the session (returning existing doc immediately with current balance if already recorded).
- Always compute `balanceBefore = fromDecimal128(user.walletBalance)`, signed delta (`+amount` for credits, `-${amount}` for debits), `balanceAfter = addUsdt(balanceBefore, signedDelta)`, and persist `walletBalance: toDecimal128(balanceAfter)` plus the `WalletTransaction` inside the same `ClientSession` (`debitForPurchase` matches `{ _id: userId, status: UserStatus.ACTIVE, $expr: { $gte: ['$walletBalance', toDecimal128(amount)] } }` via `findOneAndUpdate` inside the transaction so `decimal.js` `balanceAfter` is exact down to 4 decimals).
- Mark `WalletModule` and `ReferralsModule` clean exports and import in `AppModule`.

- [x] **Step 4: Run `wallet-referrals.e2e.spec.ts` to verify pass**

Run: `pnpm --filter @dsdukan/api test -- test/wallet-referrals.e2e.spec.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add apps/api/src/modules/wallet apps/api/src/modules/referrals apps/api/src/app.module.ts apps/api/test/wallet-referrals.e2e.spec.ts
git commit -m "feat(api): add decimal128 wallet ledger and 1% referral commission/clawback engine"
```

---

### Task 4: Encrypted `stock` Vault (`AES-256-GCM`, `payloadHash` Duplicate Guard, Bulk Upload & Atomic Multi-Item Claim)

**Files:**
- Modify: `apps/api/src/modules/catalog/packages.service.ts` (add `setStockCountCached(packageId: string, count: number, session?: ClientSession): Promise<void>` and `findDocById(packageId: string, session?: ClientSession): Promise<PackageDocument | null>`)
- Modify: `apps/api/src/modules/catalog/catalog.module.ts` (export `MongooseModule`)
- Modify: `apps/api/src/app.module.ts`
- Create: `apps/api/src/modules/stock/schemas/stock-item.schema.ts`
- Create: `apps/api/src/modules/stock/stock.service.ts`
- Create: `apps/api/src/modules/stock/stock.controller.ts`
- Create: `apps/api/src/modules/stock/stock.module.ts`
- Test: `apps/api/test/stock.e2e.spec.ts`

**Interfaces:**
- Consumes: `CatalogModule` (`PackagesService`, `Package`, `Product`), `AesGcmService`, `AuditService`, `StockItemStatus`, `FulfillmentMode`, `Permission`, `bulkUploadStockSchema`, `updateStockStatusSchema`
- Produces:
  - `StockItem`, `StockItemDocument`, `StockItemSchema` (indexes: `{ payloadHash: 1 }` unique, `{ orderId: 1 }` sparse, `{ packageId: 1, status: 1, createdAt: 1 }`)
  - `StockItemView` (`id, productId, packageId, maskedPreview, status, orderId, orderCode?, uploadedByStaffId, assignedAt, createdAt`), `BulkPreviewResult` (`totalLines, uniqueValidCount, duplicateInBatchCount, alreadyInVaultCount, duplicatesSample`), `BulkUploadResult` (`insertedCount, skippedDuplicatesCount, stockCountCached`)
  - `StockService`:
    - `normalizePayload(raw: string): string` & `hashPayload(normalized: string): string` (SHA-256 hex) & `maskPayload(normalized: string): string`
    - `previewBulkUpload(dto: BulkUploadStockDto): Promise<BulkPreviewResult>`
    - `bulkUpload(dto: BulkUploadStockDto, actor: AuditActorMeta): Promise<BulkUploadResult>`
    - `listItems(query: { packageId?: string; status?: StockItemStatus; orderId?: string; page?: number; limit?: number }): Promise<StockItemPageResult>`
    - `revealSecret(stockItemId: string, actor: AuditActorMeta): Promise<{ id: string; plaintext: string }>`
    - `updateStatus(stockItemId: string, dto: UpdateStockStatusDto, actor: AuditActorMeta): Promise<StockItemView>`
    - `claimAvailableForOrder(input: { packageId: string; quantity: number; orderId: Types.ObjectId }, session: ClientSession): Promise<Array<{ id: string; plaintext: string }>>`
    - `handleRefundedStockItems(input: { orderId: Types.ObjectId; stockItemIds?: string[]; restockItems: boolean }, session: ClientSession): Promise<{ affectedIds: string[]; refundedQuantity: number; affectedPackageId: string }>`
    - `syncPackageStockCount(packageId: string, session?: ClientSession): Promise<number>`
  - REST (`@UseGuards(JwtCookieAuthGuard, PermissionsGuard)`):
    - `GET /api/v1/stock` (`@RequirePermissions(Permission.STOCK_UPLOAD)`)
    - `POST /api/v1/stock/preview`, `POST /api/v1/stock/upload` (`@RequirePermissions(Permission.STOCK_UPLOAD)`)
    - `GET /api/v1/stock/:id/reveal` (`@RequirePermissions(Permission.STOCK_VIEW_SECRET)`)
    - `PATCH /api/v1/stock/:id/status` (`@RequirePermissions(Permission.STOCK_UPLOAD)`)

- [x] **Step 1: Write failing tests for encryption at rest, `payloadHash` dedup (Review Focus #4), gated reveal, and count sync**

Write `apps/api/test/stock.e2e.spec.ts`:
- Rejects `POST /api/v1/stock/preview` or `/upload` on a non-`AUTO_STOCK` package (`400 Bad Request`).
- **Review Focus #4:** Bulk upload of `["CODE-1111", " CODE-1111 ", "CODE-2222"]` + re-upload `["CODE-2222", "CODE-3333"]` returns exact `insertedCount`, `skippedDuplicatesCount`, keeps raw MongoDB `payloadEncrypted` prefixed with `v1:` (never plaintext), never writes plaintext in `admin_audit_logs`, and sets `package.stockCountCached === 3`.
- `GET /api/v1/stock` returns `maskedPreview` (no plaintext). `GET /api/v1/stock/:id/reveal` requires `STOCK_VIEW_SECRET` (`OPERATOR`/`FINANCE` -> `403`, `MANAGER` -> `200` + decrypted plaintext + `STOCK_SECRET_REVEALED` audit log).
- `PATCH /api/v1/stock/:id/status` switches `AVAILABLE <-> INVALID` updating `stockCountCached`, and rejects switching a `SOLD` item (`400`).

- [x] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @dsdukan/api test -- test/stock.e2e.spec.ts`
Expected: FAIL (`StockModule` not found).

- [x] **Step 3: Extend `CatalogModule` and implement `StockModule`**

Important details:
- On unassigned `StockItem` creation, omit `orderId` (so sparse index `{ orderId: 1 }` stays sparse; never write `orderId: null`!).
- `claimAvailableForOrder` executes `quantity` sequential FIFO `stockItemModel.findOneAndUpdate({ packageId, status: StockItemStatus.AVAILABLE }, { $set: { status: StockItemStatus.SOLD, orderId, assignedAt: new Date() } }, { sort: { createdAt: 1, _id: 1 }, new: true, session })`; if any iteration returns `null`, throw `ConflictException({ code: 'INSUFFICIENT_STOCK', message: ... })` so the caller transaction aborts cleanly.
- `handleRefundedStockItems` sets refunded `SOLD` items to `restockItems ? AVAILABLE : INVALID` (`$unset: { orderId: 1, assignedAt: 1 }` when restocked; keep `orderId` when `INVALID` so order audit history stays traceable), updates only non-already-refunded items, and calls `syncPackageStockCount`.

- [x] **Step 4: Run `stock.e2e.spec.ts` to verify pass**

Run: `pnpm --filter @dsdukan/api test -- test/stock.e2e.spec.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add apps/api/src/modules/catalog apps/api/src/modules/stock apps/api/src/app.module.ts apps/api/test/stock.e2e.spec.ts
git commit -m "feat(api): add aes-256-gcm stock vault with payloadHash dedup and atomic claim"
```

---

### Task 5: `orders` Module, `AUTO_STOCK` Multi-Qty Atomic Checkout, Full/Partial Refunds & Concurrency Stress Tests

**Files:**
- Create: `apps/api/src/modules/orders/schemas/order.schema.ts`
- Create: `apps/api/src/modules/orders/orders.service.ts`
- Create: `apps/api/src/modules/orders/orders.controller.ts`
- Create: `apps/api/src/modules/orders/orders.module.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `apps/api/test/orders.e2e.spec.ts`, `apps/api/test/orders-concurrency.e2e.spec.ts`

**Interfaces:**
- Consumes: `UsersModule`, `WalletModule`, `ReferralsModule`, `StockModule`, `CatalogModule` (`Product`, `Package`), `SettingsService`, `StaffService`, `AesGcmService`, `AuditService`, `createOrderCheckoutSchema`, `refundOrderSchema`, `rejectOrderNoRefundSchema`
- Produces:
  - `Order`, `OrderDocument`, `OrderSchema` (all 8 indexes from `Project Plan.md` Section 3.2; omit `externalApiRef` when absent so sparse index remains sparse)
  - `OrderSummaryView`, `OrderDetailView`, `OrdersPageResult`, `CustomerOrderView`
  - `OrdersService`:
    - `createAutoStockOrder(input: { userId: string; dto: CreateOrderCheckoutDto }): Promise<{ order: CustomerOrderView; deliveredItems: string[]; duplicateReplay: boolean }>`
    - `refundOrder(orderId: string, dto: RefundOrderDto, actor: AuditActorMeta): Promise<OrderDetailView>`
    - `rejectOrderNoRefund(orderId: string, dto: RejectOrderNoRefundDto, actor: AuditActorMeta): Promise<OrderDetailView>`
    - `findAll(query: { search?: string; status?: OrderStatus; fulfillmentMode?: FulfillmentMode; userId?: string; page?: number; limit?: number }): Promise<OrdersPageResult>`
    - `findById(id: string): Promise<OrderDetailView>`
    - `listByUser(userId: string, page?: number, limit?: number): Promise<{ items: CustomerOrderView[]; total: number; page: number; limit: number }>`
  - REST (`@UseGuards(JwtCookieAuthGuard, PermissionsGuard)`):
    - `GET /api/v1/orders`, `GET /api/v1/orders/:id` (`@RequirePermissions(Permission.ORDERS_VIEW)`)
    - `POST /api/v1/orders/:id/refund` (`@RequirePermissions(Permission.ORDERS_REFUND)`)
    - `POST /api/v1/orders/:id/reject-no-refund` (`@RequirePermissions(Permission.ORDERS_REFUND)` + role check `SUPER_ADMIN | MANAGER | FINANCE`)

- [x] **Step 1: Write failing functional and concurrency stress tests (Review Focus #1, #3, #4, #5)**

Write `apps/api/test/orders.e2e.spec.ts`:
- Multi-qty `AUTO_STOCK` checkout (`quantity: 2` on `$3.0000` package): validates required `inputSchema` regexes, encrypts sensitive fields, debits `6.0000` USDT, claims 2 FIFO items, marks `COMPLETED`, encrypts `deliveryDataEncrypted`, credits User A (`referrer`) exact `0.0600` (`1%`), decrements `stockCountCached`.
- **Review Focus #5:** Checkout throws `503 ServiceUnavailableException` when `maintenanceMode === true`, and `403 ForbiddenException` when user is `RESTRICTED` or `BLOCKED`, with zero wallet debit and zero stock claim. Also rejects `quantity > package.maxQuantity` (`400`) and non-`AUTO_STOCK` modes (`400`, reserved for Phases 3–4).
- **Review Focus #3 + Item-Level Partial Refund:** Refunding 1 of 2 items (`mode: 'PARTIAL_ITEMS'`, default `restockItems: false`) sets order to `PARTIALLY_REFUNDED` (`refundedQuantity: 1`, `refundedAmount: '3.0000'`), credits buyer `3.0000`, marks that stock item `INVALID` (`stockCountCached` unchanged), and claws back exact `0.0300` from referrer (driving negative if already spent). Subsequent `FULL` remaining refund refunds remaining `1` item (`3.0000`), transitions to `REFUNDED`, marks 2nd item `INVALID`, and claws back remaining `0.0300`. Trying to refund > remaining or already-refunded item returns `400`.
- `OPERATOR` exceeding `operatorAutoRefundCap` is rejected with `403`; `OPERATOR` attempting `POST /api/v1/orders/:id/reject-no-refund` receives `403`, while `FINANCE` transitions a non-refunded eligible order (`PAID | PROCESSING_API | QUEUED_MANUAL | IN_PROGRESS_MANUAL | FAILED_PENDING_REFUND`) to `REJECTED_NO_REFUND` with mandatory reason and audit log.

Write `apps/api/test/orders-concurrency.e2e.spec.ts`:
- **Review Focus #1:** Seed `3` `AVAILABLE` stock items, give Buyer B & Buyer C `20.0000 USDT` each, launch `Promise.allSettled([buy(B, qty=2), buy(C, qty=2)])`. Assert exactly `1` succeeds (claiming `2` distinct items, debited once) and `1` fails (`409` / insufficient stock, `walletBalance` untouched at `20.0000`), and `package.stockCountCached === 1`. Run 2nd stress test: `5` parallel buyers each ordering `qty=1` against `2` stock items -> exactly `2` fulfilled, `3` cleanly rejected, zero shared `stockItemId`s, `stockCountCached === 0`.
- **Review Focus #4:** Launch `Promise.all([buy(B, qty=1, key='same-key'), buy(B, qty=1, key='same-key')])` -> both return the SAME `orderCode`, wallet debited once, stock claimed once.

- [x] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @dsdukan/api test -- test/orders.e2e.spec.ts test/orders-concurrency.e2e.spec.ts`
Expected: FAIL (`OrdersModule` not defined).

- [x] **Step 3: Implement `order.schema.ts`, `orders.service.ts`, `orders.controller.ts`, and `orders.module.ts`**

Key concurrency & math rules:
- Use `executeTransactionWithRetry` helper wrapping `connection.startSession()` + `session.withTransaction(...)` and retrying up to 5 times on MongoDB `TransientTransactionError` / `UnknownTransactionCommitResult` / `WriteConflict` (`code === 112`), so `Promise.all` WiredTiger write conflicts cleanly retry and observe updated stock state (causing losing buyers to fail with `INSUFFICIENT_STOCK` cleanly instead of uncaught code `112`).
- Idempotency check happens at start of `createAutoStockOrder` (and inside `E11000` `idempotencyKey` catch) returning `{ order, deliveredItems, duplicateReplay: true }`.
- When pre-syncing stock on abort (`INSUFFICIENT_STOCK`), run `syncPackageStockCount(packageId)` **outside** the aborted transaction so `packages.stockCountCached` self-heals accurately!

- [x] **Step 4: Run both order test suites to verify pass**

Run: `pnpm --filter @dsdukan/api test -- test/orders.e2e.spec.ts test/orders-concurrency.e2e.spec.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add apps/api/src/modules/orders apps/api/src/app.module.ts apps/api/test/orders.e2e.spec.ts apps/api/test/orders-concurrency.e2e.spec.ts
git commit -m "feat(api): add orders module with atomic auto-stock checkout, partial refunds, and race tests"
```

---

### Task 6: Per-Bot Rate-Limited BullMQ Notification Queue, Safe `<tg-emoji>` HTML Sender & `worker.ts`

**Files:**
- Modify: `apps/api/package.json` (dependencies: `grammy`, `bullmq`; script: `"start:worker": "node dist/worker.js"`)
- Modify: `.env.example` (add `CUSTOMER_BOT_TOKEN=`, `CUSTOMER_BOT_WEBHOOK_SECRET=`, `CUSTOMER_BOT_WEBHOOK_URL=`)
- Create: `apps/api/src/modules/notifications/telegram-html.util.ts`
- Create: `apps/api/src/modules/notifications/customer-copy.ts`
- Create: `apps/api/src/modules/notifications/notifications.types.ts`
- Create: `apps/api/src/modules/notifications/notifications.service.ts`
- Create: `apps/api/src/modules/notifications/notifications.worker.ts`
- Create: `apps/api/src/modules/notifications/notifications.module.ts`
- Create: `apps/api/src/worker.module.ts`
- Create: `apps/api/src/worker.ts`
- Modify: `apps/api/src/app.module.ts`, `apps/api/src/modules/orders/orders.service.ts`, `apps/api/src/modules/wallet/wallet.service.ts`
- Test: `apps/api/test/telegram-html-notifications.spec.ts`

**Interfaces:**
- Consumes: `ConfigService`, `UsersModule`, `WalletService`, `OrdersService`
- Produces:
  - `escapeHtml(text: string): string`
  - `renderEmojiTag(customEmojiId: string | null | undefined, fallbackEmoji: string): string`
  - `stripTgEmojiTags(html: string): string`
  - `isTelegramEmojiOrEntity400(err: unknown): boolean`
  - `sendHtmlWithEmojiFallback(api: TelegramHtmlApi, chatId: string | number, html: string, extra?: TelegramSendExtra): Promise<unknown>`
  - `editHtmlWithEmojiFallback(api: TelegramHtmlApi, chatId: string | number, messageId: number, html: string, extra?: TelegramSendExtra): Promise<unknown>`
  - `CUSTOMER_COPY` dictionary (welcome, maintenance, restricted, catalog, shortfall, confirm, receipt, refund/clawback, admin credit/debit, referral earned)
  - `NOTIFICATION_TRANSPORT` & `NotificationTransport` (`BullMqNotificationTransport` with queue name `tg-notify-${botId}` and OSS worker `limiter: { max: 20, duration: 1000 }` `< 25 msg/sec`, honoring Telegram `429` `parameters.retry_after` via `Worker.RateLimitError` / `delay`, completing cleanly on `403`; `InMemoryNotificationTransport` used when `NODE_ENV === 'test'`)
  - `NotificationsService`: `enqueueCustomerMessage(...)`, `enqueueBotMessage(...)`
  - `apps/api/src/worker.ts` booting `WorkerModule`

- [x] **Step 1: Install `grammy` and `bullmq` in `@dsdukan/api` and update `.env.example` & `apps/api/package.json`**

Run: `pnpm --filter @dsdukan/api add grammy bullmq` (attempt sandboxed first; if npm registry fails offline, re-run ONLY that `pnpm` command with `BypassSandbox: true` keeping the same `toolSummary`). Add `"start:worker": "node dist/worker.js"` to `apps/api/package.json` and document `CUSTOMER_BOT_TOKEN`, `CUSTOMER_BOT_WEBHOOK_SECRET`, `CUSTOMER_BOT_WEBHOOK_URL` in `.env.example` (never inspect or alter `.env`).

- [x] **Step 2: Write failing tests in `apps/api/test/telegram-html-notifications.spec.ts`**

Test assertions:
- `escapeHtml('<script>&"')` -> `'&lt;script&gt;&amp;&quot;'`.
- `renderEmojiTag('5368324170671202286', '💎')` -> `'<tg-emoji emoji-id="5368324170671202286">💎</tg-emoji>'`; `renderEmojiTag(null, '💎')` -> `'💎'`.
- **Review Focus #5:** `sendHtmlWithEmojiFallback` and `editHtmlWithEmojiFallback` catch `GrammyError` with `error_code: 400` and description containing `CUSTOM_EMOJI_INVALID` or `can't parse entities`, call `stripTgEmojiTags(html)` preserving inner `💎` fallback text, and retry once; a `500` error is NOT retried and rethrows.
- `BullMqNotificationTransport.queueNameForBot('customer') === 'tg-notify-customer'` and `queueNameForBot('bot-abc') === 'tg-notify-bot-abc'`, configured with `limiter: { max: 20, duration: 1000 }`.
- `NotificationsWorker.dispatchJob` completes cleanly without rethrow on simulated Telegram `403 Forbidden: bot was blocked by the user`, and translates `429` `retry_after: 5` into a rate-limit signal.
- Completing an `AUTO_STOCK` order in `OrdersService` and refunding/adjusting wallet triggers enqueued notifications on the test `NOTIFICATION_TRANSPORT` (asserting customer delivery notification, 1% referrer commission alert, refund alert, and referrer clawback alert without blocking or corrupting the DB transaction).

- [x] **Step 3: Run tests to verify they fail**

Run: `pnpm --filter @dsdukan/api test -- test/telegram-html-notifications.spec.ts`
Expected: FAIL (`telegram-html.util` / `NotificationsModule` missing).

- [x] **Step 4: Implement safe HTML helper, English copy dictionary, `NotificationsModule`, `worker.ts`, and post-commit hooks**

Make `NotificationsModule` `@Global()` (or optional `@Optional() NotificationsService` in `OrdersService` and `WalletService`) so existing Phase 1/2 unit tests work cleanly while full `AppModule` enqueues post-commit messages **after** `session.withTransaction` commits (never inside the uncommitted tx). Implement `OnModuleDestroy` on `BullMqNotificationTransport` and `NotificationsWorker` to close queues and workers cleanly on shutdown. In `worker.module.ts`, import `ConfigModule`, `MongooseModule`, `CryptoModule`, `RedisModule`, `NotificationsModule`. Ensure `pnpm --filter @dsdukan/api build` emits `apps/api/dist/worker.js`.

- [x] **Step 5: Run tests and API build to verify pass**

Run: `pnpm --filter @dsdukan/api test -- test/telegram-html-notifications.spec.ts && pnpm --filter @dsdukan/api build`
Expected: PASS and `apps/api/dist/worker.js` exists.

- [x] **Step 6: Commit**

```bash
git add .env.example pnpm-lock.yaml apps/api
git commit -m "feat(api): add per-bot bullmq notification queue, tg-emoji fallback, and worker entrypoint"
```

---

### Task 7: Main Customer Bot (`grammY` + Redis FSM, `BOT_MODE=polling|webhook`, Storefront Browse & Checkout)

**Files:**
- Create: `apps/api/src/modules/bots/customer-bot/redis-session.storage.ts`
- Create: `apps/api/src/modules/bots/customer-bot/customer-bot.context.ts`
- Create: `apps/api/src/modules/bots/customer-bot/customer-bot.handlers.ts`
- Create: `apps/api/src/modules/bots/customer-bot/customer-bot.service.ts`
- Create: `apps/api/src/modules/bots/customer-bot/customer-bot.webhook.controller.ts`
- Create: `apps/api/src/modules/bots/customer-bot/customer-bot.module.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `apps/api/test/customer-bot.e2e.spec.ts`

**Interfaces:**
- Consumes: `REDIS_CLIENT`, `ConfigService`, `UsersService`, `WalletService`, `CategoriesService`, `ProductsService`, `PackagesService`, `OrdersService`, `SettingsService`, `telegram-html.util.ts`, `CUSTOMER_COPY`
- Produces:
  - `RedisSessionStorage<CustomerSessionData>` (reads/writes JSON under `tg:sess:customer:${key}` with 1-hour `EX` TTL on every write)
  - `CustomerBotService`: `getBot(): Bot<CustomerBotContext> | null`, `processUpdate(update: Update): Promise<void>`, `onModuleInit` / `onModuleDestroy` obeying `BOT_MODE=polling|webhook` (does not start live network polling/webhook calls when `NODE_ENV === 'test'` or `CUSTOMER_BOT_TOKEN` is blank)
  - Webhook Controller (`@Controller('webhooks/telegram/customer')`): `POST /` verifying `X-Telegram-Bot-Api-Secret-Token` with `crypto.timingSafeEqual`, returning `401` on mismatch and `{ ok: true }` on valid update.

- [x] **Step 1: Write failing e2e tests using `grammY` bot API transformer + real Mongo/Redis mock state**

Write `apps/api/test/customer-bot.e2e.spec.ts` passing `CUSTOMER_BOT_TOKEN='123456:TEST_TOKEN'` & `CUSTOMER_BOT_WEBHOOK_SECRET='wh-secret-32chars'` via `createTestApiApp({ env: ... })`, attaching `bot.api.config.use(...)` to intercept outgoing Telegram API calls (returning synthetic `{ ok: true, result: ... }`, or throwing `400 CUSTOM_EMOJI_INVALID` on the 1st `sendMessage`/`editMessageText` when testing Review Focus #5):
- Webhook `POST /webhooks/telegram/customer` rejects wrong/missing secret token (`401`) and accepts valid secret (`200`).
- `/start` registers User A (`0.0000 USDT`, home menu inline buttons use Unicode emoji only, no `<tg-emoji>` in `reply_markup`); `/start ref_<UserA.referralCode>` registers User B referred by User A; **Review Focus #2:** sending `/start ref_<Other>` again ignores overwrite.
- Pure-text HTML browsing (`cat:root`, `cat:<id>:<page>`, `prod:<id>`, `pkg:<id>`, `qty:<pkgId>:<n>`) formats `<tg-emoji>` tags and survives simulated Telegram HTTP `400 CUSTOM_EMOJI_INVALID` via auto-stripped fallback retry (**Review Focus #5**).
- Wallet-first guard: selecting a package costing `10.0000` with balance `2.0000` displays shortfall `8.0000 USDT` and `[💳 Top Up Wallet]` button without creating any `Order`.
- **Review Focus #5:** Turning `maintenanceMode: true` or restricting User B blocks confirmation checkout cleanly without deducting balance or claiming stock.
- Dynamic `inputSchema` Redis FSM step test: invalid text fails `validationRegex` and re-prompts; valid value advances; `isSensitive: true` displays `••••••` on confirmation summary; confirming `2x` `AUTO_STOCK` executes atomic checkout and replies with both decrypted stock payloads; `📦 My Orders`, `💳 Wallet`, and User A's `🤝 Referral Program` (`1%` earned) render accurate live state.

- [x] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @dsdukan/api test -- test/customer-bot.e2e.spec.ts`
Expected: FAIL (`CustomerBotModule` not defined).

- [x] **Step 3: Implement Redis session storage, handlers, service (`polling|webhook`), and webhook controller**

Clean design details:
- Callback data uses compact prefixes under Telegram's 64-byte limit (`nav:home`, `cat:root`, `cat:<id>:<page>`, `prod:<id>`, `pkg:<id>`, `qty:<id>:<n>`, `buy:confirm`, `buy:cancel`, `orders:<page>`, `ord:<id>`, `wallet:home`, `wallet:ledger:<page>`, `ref:home`, `topup:coming_soon`).
- `qty` step clamps strictly between `pkg.minQuantity` and `Math.min(pkg.maxQuantity, availableCount)` (`maxQuantity` locked `=== 1` for non-`AUTO_STOCK`).
- Non-`AUTO_STOCK` products gracefully reply `"This fulfillment mode opens in Phase 3/4 — check back soon."` after browse preview so admins/testers never hit unhandled exceptions on seeded catalog items.

- [x] **Step 4: Run `customer-bot.e2e.spec.ts` to verify pass**

Run: `pnpm --filter @dsdukan/api test -- test/customer-bot.e2e.spec.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add apps/api/src/modules/bots apps/api/src/app.module.ts apps/api/test/customer-bot.e2e.spec.ts
git commit -m "feat(api): add main customer telegram bot with redis fsm, webhook secret guard, and checkout"
```

---

### Task 8: `apps/admin` `/users` CRM & Balance Adjustment + `/stock` Encrypted Vault UI

**Files:**
- Modify: `apps/admin/src/lib/auth-context.tsx` (add `canAny(permissions: Permission[]): boolean` to `usePermissions()`)
- Modify: `apps/admin/src/lib/nav-items.ts` (mount `Users`, `Stock Vault`, `Orders`)
- Modify: `apps/admin/src/components/layout/sidebar.tsx` (support `permission` or `anyPermissions` on `NavItem`)
- Create: `apps/admin/src/app/(dashboard)/users/page.tsx`
- Create: `apps/admin/src/components/users/user-detail-drawer.tsx`
- Create: `apps/admin/src/components/users/balance-adjustment-modal.tsx`
- Create: `apps/admin/src/components/users/user-status-modal.tsx`
- Create: `apps/admin/src/app/(dashboard)/stock/page.tsx`
- Create: `apps/admin/src/components/stock/bulk-upload-modal.tsx`
- Create: `apps/admin/src/components/stock/secret-reveal-dialog.tsx`
- Test: `apps/admin/test/users-page.spec.tsx`, `apps/admin/test/stock-page.spec.tsx`, `apps/admin/test/rbac-sidebar.spec.tsx` (extend for `Users`, `Stock Vault`, `Orders`, `FINANCE`, `OPERATOR`)

**Interfaces:**
- Consumes: `apiFetch`, `usePermissions`, UI primitives (`Button`, `Card`, `Input`, `Badge`, `Dialog`, `Table`, `Select`, `Textarea`, `AccessDenied`), `@dsdukan/shared` (`adminWalletAdjustmentSchema`, `updateUserStatusSchema`, `bulkUploadStockSchema`, `Permission`, `UserStatus`, `StockItemStatus`, `FulfillmentMode`, `compareUsdt`)
- Produces:
  - `usePermissions().canAny(...)` and RBAC nav visibility (`Users` visible when `canAny([USERS_VIEW, WALLET_ADJUST_BALANCE])`; `Stock Vault` when `STOCK_UPLOAD`; `Orders` when `ORDERS_VIEW`)
  - `/users` CRM & Wallet Ledger page (highlights negative balances with warning badge & filter toggle; gates Restrict/Block modal to `USERS_RESTRICT` and Balance Adjustment modal to `WALLET_ADJUST_BALANCE`)
  - `/stock` Vault page (filters catalog to `AUTO_STOCK` packages, 2-step bulk upload preview -> upload modal showing `alreadyInVaultCount` & `duplicateInBatchCount`, `STOCK_VIEW_SECRET`-gated reveal dialog)

- [x] **Step 1: Write failing React Testing Library tests in `users-page.spec.tsx` and `stock-page.spec.tsx`**

Test assertions:
- `users-page.spec.tsx`: renders users table, highlights `-0.2500 USDT` balance in negative warning styling; when signed in as `FINANCE`, shows `[Adjust Balance]` button and hides `[Change Status]`, submitting `POST /wallet/adjustments` with generated `idempotencyKey`; when signed in as `SUPPORT`, shows `[Change Status]` and hides `[Adjust Balance]`.
- `stock-page.spec.tsx`: loads `AUTO_STOCK` products/packages, opens Bulk Upload modal, runs `POST /stock/preview`, renders duplicate breakdown (`1 already in vault`), confirms `POST /stock/upload`; hides `[Reveal Secret]` when user lacks `STOCK_VIEW_SECRET`, shows & fetches `GET /stock/:id/reveal` when permission present.

- [x] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @dsdukan/admin test -- test/users-page.spec.tsx test/stock-page.spec.tsx`
Expected: FAIL (pages/components missing).

- [x] **Step 3: Implement `canAny`, Sidebar/Nav updates, `/users`, and `/stock` UI**

Match Phase 1 visual design language (Tailwind tokens, monospace USDT figures, `AccessDenied` fallback when user lacks page permissions, optimistic query invalidation after mutations).

- [x] **Step 4: Run `@dsdukan/admin` test, typecheck, and lint**

Run: `pnpm --filter @dsdukan/admin test && pnpm --filter @dsdukan/admin typecheck && pnpm --filter @dsdukan/admin lint`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add apps/admin
git commit -m "feat(admin): add users crm, balance adjustment modal, and encrypted stock vault ui"
```

---

### Task 9: `apps/admin` `/orders` Console (Full & Item-Level Partial Refunds) & Phase 2 Verification Gate 2

**Files:**
- Create: `apps/admin/src/app/(dashboard)/orders/page.tsx`
- Create: `apps/admin/src/components/orders/order-detail-drawer.tsx`
- Create: `apps/admin/src/components/orders/refund-order-modal.tsx`
- Create: `apps/admin/src/components/orders/reject-order-modal.tsx`
- Test: `apps/admin/test/orders-page.spec.tsx`
- Test: `apps/api/test/phase2-gate.e2e.spec.ts`

**Interfaces:**
- Consumes: `GET /api/v1/orders`, `GET /api/v1/orders/:id`, `POST /api/v1/orders/:id/refund`, `POST /api/v1/orders/:id/reject-no-refund`, `@dsdukan/shared` (`refundOrderSchema`, `rejectOrderNoRefundSchema`, `OrderStatus`, `FulfillmentMode`, `Permission`, `StaffRole`, `multiplyUsdt`, `computeReferralCommission1Pct`)
- Produces:
  - `/orders` Console (search by `orderCode`/user, filter by `OrderStatus` & `FulfillmentMode`, Order Detail Drawer showing timeline + inputs/24h-purge notice + delivered stock items + Refund & Reject-No-Refund actions)
  - `RefundOrderModal` (`FULL` remaining vs `PARTIAL_ITEMS` item checkbox picker computing live USDT refund total & proportional 1% clawback, `restockItems` unchecked by default -> `INVALID`)
  - `RejectOrderModal` (visible only for `SUPER_ADMIN | MANAGER | FINANCE` with `ORDERS_REFUND`, mandatory reason `>= 5` chars)
  - `apps/api/test/phase2-gate.e2e.spec.ts` implementing the complete `Project Plan.md` Verification Gate 2 journey end-to-end.

- [x] **Step 1: Write failing `/orders` UI tests and Gate 2 end-to-end API/Bot test**

Write `apps/admin/test/orders-page.spec.tsx`:
- Opens Order Detail Drawer on a `2x` `AUTO_STOCK` order, opens Refund Modal, selects `1` of `2` items in `PARTIAL_ITEMS` mode, verifies live preview shows `unitPrice` refund + `1%` clawback + `"Refunded stock items will be marked INVALID"`, and submits `POST /orders/:id/refund` with `{ mode: 'PARTIAL_ITEMS', stockItemIds: [item1], restockItems: false, reason: '...' }`.
- Asserts `OPERATOR` does NOT see `[Reject Without Refund]` whereas `FINANCE` does.

Write `apps/api/test/phase2-gate.e2e.spec.ts` exercising the exact `Project Plan.md` Gate 2 script:
1. Admin creates/uses an `AUTO_STOCK` `$10.0000` package (`maxQuantity: 5`) and uploads 3 codes (`GATE-CODE-1..3`), plus a `$0.2000` `AUTO_STOCK` spend-test package with 1 code (`SPEND-CODE-1`).
2. User A `/start` registers; User B `/start ref_<UserA.referralCode>` registers under User A (`totalReferred === 1`).
3. Finance credits User B `25.0000 USDT` via Admin API (`POST /api/v1/wallet/adjustments`).
4. User B navigates Customer Bot and buys `2x` (`20.0000 USDT`) of the `$10.0000` package, immediately receiving decrypted `GATE-CODE-1` and `GATE-CODE-2`.
5. Assert User B balance `5.0000`, User A balance `0.2000` (`1%`), `$10.0000` package `stockCountCached === 1`.
6. User A purchases the `$0.2000` `AUTO_STOCK` item (`SPEND-CODE-1`, spending User A's commission so User A balance is `0.0000`).
7. Admin issues item-level partial refund for `GATE-CODE-1` (`restockItems: false`) -> Order `PARTIALLY_REFUNDED`, User B balance `15.0000`, `GATE-CODE-1` `INVALID`, `$10.0000` package `stockCountCached` remains `1` (not restocked), User A clawed back to `-0.1000`.
8. Admin issues full remaining refund (`GATE-CODE-2`, `restockItems: false`) -> Order `REFUNDED`, User B balance `25.0000`, `GATE-CODE-2` `INVALID`, `$10.0000` package `stockCountCached` remains `1`, User A balance `-0.2000`, all `admin_audit_logs` & `wallet_transactions` invariants verified.

- [x] **Step 2: Run failing tests**

Run: `pnpm --filter @dsdukan/admin test -- test/orders-page.spec.tsx` and `pnpm --filter @dsdukan/api test -- test/phase2-gate.e2e.spec.ts`
Expected: FAIL.

- [x] **Step 3: Implement `/orders` console, detail drawer, refund modal, and reject-no-refund modal**

Keep partial item selection reactive using `multiplyUsdt(order.unitPrice, selectedIds.length)` and `computeReferralCommission1Pct(...)`; never duplicate API formatting helpers in React components.

- [x] **Step 4: Run complete Phase 2 Verification Gate 2 across the entire workspace**

Run sequentially and verify every command exits `0`:
1. `pnpm build` (must build `@dsdukan/shared`, `@dsdukan/api` + `dist/worker.js`, and `@dsdukan/admin` including `/users`, `/stock`, `/orders` routes)
2. `pnpm typecheck`
3. `pnpm lint`
4. `pnpm --filter @dsdukan/shared test`
5. `pnpm --filter @dsdukan/admin test`
6. `pnpm --filter @dsdukan/api test` (run sandboxed first; if `MongoMemoryReplSet` localhost TCP hits `EPERM`, re-run ONLY `pnpm --filter @dsdukan/api test` with `BypassSandbox: true`)

- [x] **Step 5: Commit**

```bash
git add apps/admin apps/api/test/phase2-gate.e2e.spec.ts
git commit -m "feat(admin): add orders refund console and pass phase 2 verification gate"
```
