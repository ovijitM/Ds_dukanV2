# Phase 3: Read-Only & On-Chain Crypto Top-Up Gateways Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the non-custodial, read-only crypto wallet top-up engine (`deposits` schema + replay-lock indexes, Binance Pay Regular Read-Only SAPI 15–20s auto-poll with 2h grace & Order ID + Sender Binance ID 24h fallback, Bybit Master Read-Only V5 `txID + fromMemberId` 24h verification, BEP-20 BSC `USDT` on-chain `ethers` v6 ABI verification with `>= 15` confirmations & primary/fallback RPC failover, standalone BullMQ `PaymentsWorker` in `worker.ts`), Main Customer Bot `[💳 Top Up Wallet]` + Deposit History FSM flows, and the Dark Midnight Obsidian + Emerald Ops Admin `/payments` Payment & Exception Console passing Verification Gate 3.

**Architecture:** Extends the existing NestJS 11 + Next.js 15 + `@dsdukan/shared` monorepo by adding `apps/api/src/modules/payments/` with injectable read-only gateway clients (`BINANCE_PAY_CLIENT`, `BYBIT_PAY_CLIENT`, `BSC_RPC_CLIENT`) and a BullMQ queue abstraction (`PAYMENTS_QUEUE_TRANSPORT`: `InMemoryPaymentsQueueTransport` in `test`, `BullMqPaymentsQueueTransport` in dev/prod). All verified credits run inside MongoDB `rs0` ACID transactions (`session.withTransaction`) pairing an atomic `deposits` state guard (`status !== VERIFIED_CREDITED`) with `WalletService.credit({ type: DEPOSIT, referenceType: DEPOSIT, idempotencyKey: 'dep_credit:' + depositId }, session)`, while uncredited anomalies (`BELOW_MIN_DEPOSIT`, `EXPIRED_LOOKBACK`, `NON_USDT_ASSET`, `SENDER_MISMATCH`) record `EXCEPTION` with `observedAmount` and surface on Admin `/payments` for Finance reconciliation. `WorkerModule` hosts `PaymentsWorker` alongside `NotificationsWorker`, reading live operational thresholds via `SettingsService.getFreshSettings()`.

**Tech Stack:** Existing Phase 1–2 stack (`NestJS 11`, `Mongoose 8` `rs0`, `BullMQ`, `grammY`, `Next.js 15`, `Tailwind CSS`, `TanStack Query v5`, `Zod`, `decimal.js`, `Vitest`) + `ethers@^6.13.5` (BSC ERC-20 `Transfer` ABI decoding & 18-decimal `formatUnits`).

**Spec:** [`Project Plan.md`](../../../Project%20Plan.md) · [`2026-12-04-master-roadmap.md`](./2026-12-04-master-roadmap.md)

## Global Constraints

- Inherit all Phase 1 & Phase 2 constraints (Node `>= 22`, `pnpm` workspaces, TypeScript `strict: true`, `USDT` only via `Decimal128` + `decimal.js` 4-decimal `ROUND_DOWN`, append-only `admin_audit_logs`, English-only v1 copy, never read/print/modify/stage `.env`, keep `ignoreEnvFile: process.env.NODE_ENV === 'test'`).
- **Non-Custodial Read-Only Only:** No exchange withdrawal keys or hot-wallet private keys exist anywhere in the codebase or config; only Binance Read-Only SAPI, Bybit Master Read-Only V5, and public/private BSC JSON-RPC read calls are used.
- **Exact Arrived `USDT` & Optional `requestedAmount`:** `requestedAmount` is optional/informational (`null` by default); verified deposits always credit the exact arrived `USDT` amount truncated downward to 4 decimals (`roundDownUsdt4`). Uncredited `EXCEPTION` rows keep `creditedAmount = 0.0000` and store `observedAmount` for Finance review.
- **Global Replay Locks & Anti-Hijack Invariant:** `deposits` enforces unique sparse indexes on `providerTxId`, `providerOrderId`, and lowercased `txHash` (all three fields MUST be omitted/`undefined` when unset, never `null` or `""`). `SENDER_MISMATCH` hijack attempts MUST NOT write `providerTxId`/`providerOrderId` onto the attacker's deposit so the legitimate owner is never blocked from claiming their transfer.
- **Official BSC-USD Contract & Confirmations:** Hardcode BSC-USD contract `0x55d398326f99059ff775485246999027b3197955` (18 decimals), ERC-20 `Transfer` topic `0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef`, and minimum `15` confirmations (`latestBlock - txBlock + 1 >= 15`).
- **Admin UI Visual Standard:** All `/payments` pages, drawers, and modals MUST follow the Dark Midnight Obsidian (`#090E1A` canvas, `#0C1220` rail, `#111827` surface, `#1F2A3F` border) + Emerald (`#22C55E`) / Cyan / Violet theme and existing `components/ui/*` primitives with monospace `.tabular-nums` for `USDT` and zero light-only utility classes.
- **RBAC Continuity:** `GET /api/v1/payments/deposits*` requires `Permission.PAYMENTS_VIEW`; `POST /api/v1/payments/deposits/:id/{reconcile,recheck}` requires `Permission.PAYMENTS_RECONCILE` (`SUPER_ADMIN` and `FINANCE` only; `403` for `MANAGER`, `OPERATOR`, `SUPPORT`).
- **Test Environment Discipline:** All unit, Admin UI, and `MongoMemoryReplSet` e2e tests run 100% deterministically offline using mocked `fetch` / injected gateway clients (`BINANCE_PAY_CLIENT`, `BYBIT_PAY_CLIENT`, `BSC_RPC_CLIENT`), `InMemoryPaymentsQueueTransport`, `InMemoryNotificationTransport`, and `ioredis-mock` (zero live Binance/Bybit/BSC/Telegram network calls).

## Review Focus

1. **Attacker screenshot hijacking via `SENDER_MISMATCH` causing DoS on the real owner's `orderId`/`txID`** -> A `SENDER_MISMATCH` attempt records `EXCEPTION (SENDER_MISMATCH)` on the attacker's deposit **without** writing `providerOrderId` or `providerTxId` onto the unique sparse index fields, so when the real owner subsequently submits the same `orderId`/`txID` with their valid sender ID, their deposit credits cleanly (pinned in **Task 3** & **Task 4**).
2. **Binance SAPI outgoing payouts (`amount < 0`) or stale cross-process `SettingsService` cache in `worker.ts`** -> `BinancePayClient` / `pollBinancePayDeposits()` strictly ignores `amount <= 0` outgoing transfers, and `SettingsService.getFreshSettings()` reads live `system_settings` from MongoDB so Admin edits to `minDepositUsdt` or `bep20ReceivingAddress` immediately take effect in the standalone worker without restart (pinned in **Task 1** & **Task 3**).
3. **Mixed-case BEP-20 `txHash` replay across users, multi-log BSC transactions, & 18-decimal precision truncation** -> `txHash` is normalized `.trim().toLowerCase()` before replay-lock lookup/insert so `0xABC...` and `0xabc...` collide on the unique sparse index; multi-log `Transfer` events to `receivingAddress` in one tx are summed via `BigInt` and formatted at 18 decimals using `roundDownUsdt4` with zero float math (pinned in **Task 5**).
4. **Concurrent race between Binance 15–20s auto-poll, user Order ID fallback, and Finance manual reconciliation on the same deposit** -> Atomic `status !== VERIFIED_CREDITED` guard + unique `deposits.providerTxId`/`providerOrderId` + unique `wallet_transactions.idempotencyKey` (`dep_credit:<depositId>`) guarantee exact single wallet credit with zero double-credit under parallel calls (pinned in **Task 2** & **Task 3**).
5. **Send-first transfers (`txTimestamp < deposit.createdAt` within 24h) vs `> 24h` transfers (`EXPIRED_LOOKBACK`), and `BELOW_MIN_DEPOSIT` / `NON_USDT_ASSET` visibility** -> Send-first transfers within `depositLookbackHours` auto-credit cleanly on Binance fallback, Bybit, and BEP-20; transfers older than `depositLookbackHours`, below `minDepositUsdt`, or using non-USDT assets are persisted as `EXCEPTION` with `observedAmount` and surfaced to Finance on `/payments` (never silently dropped) while leaving `creditedAmount` at `0.0000` until reconciled (pinned in **Task 3**, **Task 4**, **Task 5**, & **Task 7**).

---

## File Structure

| Path | Responsibility |
| :--- | :--- |
| `packages/shared/src/schemas/payments.schema.ts`, `packages/shared/src/index.ts` | Canonical BSC constants (`BSC_USDT_CONTRACT`, `BSC_MIN_CONFIRMATIONS`, `ERC20_TRANSFER_TOPIC`) and Zod schemas for deposit intents, Binance fallback, Bybit verification, BEP-20 `txHash` submission, and Finance reconciliation |
| `apps/api/package.json`, `.env.example` | Add `ethers@^6.13.5` to `@dsdukan/api`; document Phase 3 Binance RO, Bybit RO, and BSC RPC env vars in `.env.example` |
| `apps/api/src/modules/settings/settings.service.ts` | Add `getFreshSettings()` bypassing in-process cache so standalone `worker.ts` always observes live Admin `/settings` changes |
| `apps/api/src/modules/notifications/customer-copy.ts` | Add English HTML templates `depositCredited`, `depositException`, `depositRejected` and update `restricted` copy to mention orders & deposits |
| `apps/api/src/modules/payments/schemas/deposit.schema.ts` | `deposits` Mongoose schema with all spec fields + `observedAmount`, `providerTimestamp`, `providerMeta`, and exact 6 spec indexes (sparse unique fields omitted when unset) |
| `apps/api/src/modules/payments/payments.types.ts` | Gateway client interfaces (`IBinancePayClient`, `IBybitPayClient`, `IBscRpcClient`), queue transport interface (`IPaymentsQueueTransport`), DI tokens, and API view DTOs |
| `apps/api/src/modules/payments/clients/{binance-pay,bybit-pay,bsc-rpc}.client.ts` | Read-only HMAC-SHA256 Binance SAPI client, Bybit V5 Master Read-Only client, and primary+fallback BSC JSON-RPC client with `ethers` v6 ERC-20 `Transfer` ABI decoding |
| `apps/api/src/modules/payments/payments-queue.service.ts`, `payments.worker.ts` | Per-environment BullMQ/in-memory payment job transport (`payments-bep20`, `payments-poll`) and standalone BullMQ worker (15–20s Binance poller + BEP-20 confirmation worker) wired into `WorkerModule` |
| `apps/api/src/modules/payments/payments.service.ts`, `payments.controller.ts`, `payments.module.ts` | Deposit lifecycle, ACID credit + negative-balance settlement, Binance/Bybit/BEP-20 verifiers, exception classification, RBAC-gated `/api/v1/payments/deposits*` endpoints, and Finance reconciliation |
| `apps/api/src/app.module.ts`, `apps/api/src/worker.module.ts` | Register `PaymentsModule` in `AppModule` and wire `AuditModule`/`StaffModule`/`AuthModule`/`SettingsModule`/`UsersModule`/`WalletModule`/`PaymentsModule` + `PaymentsWorker` in `WorkerModule` |
| `apps/api/src/modules/bots/customer-bot/{customer-bot.context,customer-bot.module,customer-bot.service,customer-bot.handlers}.ts` | Live `[💳 Top Up Wallet]` (`topup:home`), Binance Pay auto-poll + Order ID/Sender ID 2-step FSM, Bybit Sender UID/TxID 2-step FSM, BEP-20 TxHash 1-step FSM, and Deposit History (`wallet:deposits:<page>`) |
| `apps/admin/src/lib/nav-items.ts`, `apps/admin/src/app/(dashboard)/{overview,audit-logs,payments}/page.tsx`, `apps/admin/src/components/payments/{deposit-detail-drawer,reconcile-deposit-modal}.tsx` | Mount `/payments` nav + overview quick action + `payments` audit filter, build Dark Midnight Obsidian Payment & Exception Console, BscScan links, detail drawer (`escapeDisabled`), and Finance reconcile modal |

---

### Task 1: `@dsdukan/shared` Payments Schemas & BSC Constants, `ethers` v6 Dependency, `.env.example`, and `SettingsService.getFreshSettings()`

**Files:**
- Create: `packages/shared/src/schemas/payments.schema.ts`
- Modify: `packages/shared/src/index.ts`
- Modify: `apps/api/package.json`
- Modify: `.env.example`
- Modify: `apps/api/src/modules/settings/settings.service.ts:61-85`
- Test: `packages/shared/test/phase3-payments-schemas.spec.ts`, `apps/api/test/settings-bootstrap.e2e-spec.ts`

**Interfaces:**
- Consumes (`@dsdukan/shared` Phase 1–2): `DepositMethod`, `DepositStatus`, `DepositExceptionCode` (`enums.ts`); `positiveUsdtAmountSchema` (`usdt.ts`)
- Produces (`@dsdukan/shared`):
  - `BSC_USDT_CONTRACT = '0x55d398326f99059ff775485246999027b3197955'`
  - `BSC_MIN_CONFIRMATIONS = 15`
  - `ERC20_TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'`
  - `txHashSchema` (trims, lowercases, validates `/^0x[a-f0-9]{64}$/`)
  - `createDepositIntentSchema` / `CreateDepositIntentDto`
  - `verifyBinanceFallbackSchema` / `VerifyBinanceFallbackDto`
  - `verifyBybitDepositSchema` / `VerifyBybitDepositDto`
  - `submitBep20TxHashSchema` / `SubmitBep20TxHashDto`
  - `reconcileDepositSchema` / `ReconcileDepositDto` (`action: 'CREDIT' | 'MARK_EXPIRED'`, conditional positive `amount` required when `action === 'CREDIT'`, mandatory `note` min 3 max 500)
- Produces (`@dsdukan/api`):
  - `SettingsService.getFreshSettings(): Promise<SystemSettingsView>`

- [ ] **Step 1: Write failing shared schema tests and fresh-settings test**

```ts
// packages/shared/test/phase3-payments-schemas.spec.ts
import { describe, expect, it } from 'vitest';
import {
  BSC_MIN_CONFIRMATIONS,
  BSC_USDT_CONTRACT,
  DepositMethod,
  ERC20_TRANSFER_TOPIC,
  createDepositIntentSchema,
  reconcileDepositSchema,
  submitBep20TxHashSchema,
  txHashSchema,
  verifyBinanceFallbackSchema,
  verifyBybitDepositSchema,
} from '../src';

describe('Phase 3 payments schemas and BSC constants', () => {
  it('exports canonical BSC USDT contract, Transfer topic, and 15 confirmation floor', () => {
    expect(BSC_USDT_CONTRACT).toBe('0x55d398326f99059ff775485246999027b3197955');
    expect(ERC20_TRANSFER_TOPIC).toBe(
      '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
    );
    expect(BSC_MIN_CONFIRMATIONS).toBe(15);
  });

  it('normalizes mixed-case txHash to lowercase and rejects malformed hashes', () => {
    const hash = '  0x' + 'AbCdEf01'.repeat(8) + '  ';
    expect(txHashSchema.parse(hash)).toBe('0x' + 'abcdef01'.repeat(8));
    expect(txHashSchema.safeParse('0x1234').success).toBe(false);
    expect(submitBep20TxHashSchema.parse({ depositId: '507f1f77bcf86cd799439011', txHash: hash }).txHash).toBe(
      '0x' + 'abcdef01'.repeat(8),
    );
  });

  it('validates deposit intent, Binance fallback, Bybit verify, and Finance reconcile DTOs', () => {
    expect(
      createDepositIntentSchema.parse({ method: DepositMethod.BINANCE_PAY_RO }).requestedAmount,
    ).toBeUndefined();
    expect(
      verifyBinanceFallbackSchema.parse({ orderId: ' 298347123 ', senderBinanceId: ' 98765432 ' }),
    ).toEqual({ orderId: '298347123', senderBinanceId: '98765432' });
    expect(
      verifyBybitDepositSchema.parse({ txId: ' BYB-123 ', senderBybitUid: ' 445566 ' }),
    ).toEqual({ txId: 'BYB-123', senderBybitUid: '445566' });

    expect(
      reconcileDepositSchema.safeParse({ action: 'CREDIT', note: 'Missing amount' }).success,
    ).toBe(false);
    expect(
      reconcileDepositSchema.parse({
        action: 'CREDIT',
        amount: '12.5000',
        note: 'Verified expired lookback transfer on Binance SAPI',
      }),
    ).toMatchObject({ action: 'CREDIT', amount: '12.5000' });
    expect(
      reconcileDepositSchema.parse({
        action: 'MARK_EXPIRED',
        note: 'Invalid non-USDT asset cannot be credited',
      }),
    ).toMatchObject({ action: 'MARK_EXPIRED' });
  });
});
```

Also append an assertion to `apps/api/test/settings-bootstrap.e2e-spec.ts` verifying that when `system_settings` is updated directly in MongoDB (simulating an Admin write in the API process), `settingsService.getFreshSettings()` returns the newly persisted `minDepositUsdt` and `bep20ReceivingAddress` immediately without stale cache.

- [ ] **Step 2: Run shared test to verify it fails**

Run: `pnpm --filter @dsdukan/shared test test/phase3-payments-schemas.spec.ts`
Expected: FAIL (missing exports from `../src`)

- [ ] **Step 3: Implement `payments.schema.ts`, export in `packages/shared/src/index.ts`, install `ethers@^6.13.5` in `apps/api`, update `.env.example`, and add `SettingsService.getFreshSettings()`**

- Create `packages/shared/src/schemas/payments.schema.ts` with `BSC_USDT_CONTRACT`, `BSC_MIN_CONFIRMATIONS`, `ERC20_TRANSFER_TOPIC`, `txHashSchema`, `createDepositIntentSchema`, `verifyBinanceFallbackSchema`, `verifyBybitDepositSchema`, `submitBep20TxHashSchema`, and `reconcileDepositSchema` (using `.superRefine` to require `amount` when `action === 'CREDIT'`).
- Re-export `./schemas/payments.schema` from `packages/shared/src/index.ts`.
- Install `ethers@^6.13.5` in `apps/api` (`pnpm --filter @dsdukan/api add ethers@^6.13.5`).
- Append Phase 3 read-only gateway env vars to `.env.example` (`BINANCE_RO_API_KEY`, `BINANCE_RO_API_SECRET`, `BINANCE_API_BASE_URL=https://api.binance.com`, `BINANCE_POLL_INTERVAL_MS=15000`, `BYBIT_RO_API_KEY`, `BYBIT_RO_API_SECRET`, `BYBIT_API_BASE_URL=https://api.bybit.com`, `BSC_RPC_PRIMARY_URL=https://bsc-dataseed.binance.org/`, `BSC_RPC_FALLBACK_URLS=https://bsc-dataseed1.defibit.io/,https://bsc-dataseed1.ninicoin.io/`, `BSC_MIN_CONFIRMATIONS=15`). Never read or modify `.env`.
- Add `async getFreshSettings(): Promise<SystemSettingsView>` to `apps/api/src/modules/settings/settings.service.ts` that bypasses `this.cachedView` by calling `this.ensureDefaults()` (which queries MongoDB directly and refreshes `this.cachedView`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @dsdukan/shared test && pnpm --filter @dsdukan/api test test/settings-bootstrap.e2e-spec.ts`
Expected: PASS (`@dsdukan/shared` 5 files passing; `settings-bootstrap.e2e-spec.ts` passing)

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/schemas/payments.schema.ts packages/shared/src/index.ts packages/shared/test/phase3-payments-schemas.spec.ts apps/api/package.json pnpm-lock.yaml .env.example apps/api/src/modules/settings/settings.service.ts apps/api/test/settings-bootstrap.e2e-spec.ts
git commit -m "feat(shared): add phase 3 payments schemas, bsc constants, ethers dependency, and fresh settings read"
```

---

### Task 2: `deposits` Schema, Replay-Lock Indexes, Core `PaymentsService` ACID Engine, Customer Copy & RBAC Admin API

**Files:**
- Create: `apps/api/src/modules/payments/schemas/deposit.schema.ts`
- Create: `apps/api/src/modules/payments/payments.types.ts`
- Create: `apps/api/src/modules/payments/payments.service.ts`
- Create: `apps/api/src/modules/payments/payments.controller.ts`
- Create: `apps/api/src/modules/payments/payments.module.ts`
- Modify: `apps/api/src/modules/notifications/customer-copy.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `apps/api/test/payments-core.e2e.spec.ts`

**Interfaces:**
- Consumes: `WalletService.credit` (`WalletTxType.DEPOSIT`, `WalletReferenceType.DEPOSIT`), `SettingsService.getFreshSettings`, `AuditService.record`, `NotificationsService.enqueueCustomerMessage`, `User` model (`UsersModule`), `JwtCookieAuthGuard`, `PermissionsGuard`, `@RequirePermissions`
- Produces (`apps/api/src/modules/payments/`):
  - `Deposit`, `DepositDocument`, `DepositSchema` (collection `'deposits'`, 6 spec indexes: `{ depositCode: 1 }` unique, `{ providerTxId: 1 }` unique sparse, `{ providerOrderId: 1 }` unique sparse, `{ txHash: 1 }` unique sparse, `{ userId: 1, createdAt: -1 }`, `{ status: 1, method: 1, expiresAt: 1 }`)
  - DI tokens in `payments.types.ts`: `BINANCE_PAY_CLIENT`, `BYBIT_PAY_CLIENT`, `BSC_RPC_CLIENT`, `PAYMENTS_QUEUE_TRANSPORT`
  - `IBinancePayClient`, `IBybitPayClient`, `IBscRpcClient`, `IPaymentsQueueTransport`, `DepositView`, `DepositDetailView`, `DepositsPageResult`, `DepositsStatusSummary`, `DepositVerificationResult`
  - `PaymentsService`:
    - `createDepositIntent(params: { userId: string; method: DepositMethod; requestedAmount?: string | null; now?: Date }): Promise<DepositView>`
    - `creditDepositAtomically(params: CreditDepositParams): Promise<{ deposit: DepositView; balanceAfter: string; newlyCredited: boolean }>`
    - `recordDepositException(params: RecordDepositExceptionParams): Promise<DepositView>`
    - `expireStaleBinanceDeposits(now?: Date): Promise<number>`
    - `listDeposits(query: ListDepositsQuery): Promise<DepositsPageResult>`
    - `listUserDeposits(userId: string, page?: number, limit?: number): Promise<DepositsPageResult>`
    - `findById(id: string): Promise<DepositDetailView>`
    - `reconcileDeposit(id: string, dto: ReconcileDepositDto, actor: AuditActorMeta): Promise<DepositDetailView>`
    - `recheckDeposit(id: string, actor: AuditActorMeta): Promise<DepositDetailView>` (stubbed cleanly for non-BEP20 or until Task 5 wires `verifyBep20Deposit`)
  - REST endpoints (`@Controller('payments')`):
    - `GET /api/v1/payments/deposits` (`Permission.PAYMENTS_VIEW`)
    - `GET /api/v1/payments/deposits/:id` (`Permission.PAYMENTS_VIEW`)
    - `POST /api/v1/payments/deposits/:id/reconcile` (`Permission.PAYMENTS_RECONCILE`)
    - `POST /api/v1/payments/deposits/:id/recheck` (`Permission.PAYMENTS_RECONCILE`)
  - `CUSTOMER_COPY.depositCredited`, `CUSTOMER_COPY.depositException`, `CUSTOMER_COPY.depositRejected`

- [ ] **Step 1: Write failing e2e test `apps/api/test/payments-core.e2e.spec.ts`**

Test assertions to pin:
1. Creating multiple `PENDING` deposits (with unset `providerTxId`, `providerOrderId`, `txHash`) succeeds without triggering sparse-unique `E11000` collisions, and generates unique `DEP-<6 HEX>` codes.
2. `RESTRICTED`, `BLOCKED`, or `maintenanceMode === true` rejects `createDepositIntent` cleanly (`ForbiddenException` / `ServiceUnavailableException`) with zero persisted deposit.
3. `creditDepositAtomically` executes inside a single MongoDB `rs0` ACID transaction: transitions `PENDING -> VERIFIED_CREDITED`, writes `wallet_transactions` (`type: DEPOSIT`, `referenceType: DEPOSIT`, `idempotencyKey: dep_credit:<id>`), settles a negative user balance (e.g. `-0.2500 + 5.12349 = 4.8734` truncated to 4 decimals), and enqueues `CUSTOMER_COPY.depositCredited` once.
4. Parallel concurrent calls to `creditDepositAtomically` (and `reconcileDeposit`) on the same deposit credit the wallet **strictly once** with zero double-credit.
5. Unique sparse replay locks reject duplicate `providerTxId`, `providerOrderId`, or lowercased `txHash` across distinct deposits.
6. Admin REST RBAC: `SUPER_ADMIN` and `FINANCE` can `GET /api/v1/payments/deposits`, `GET /api/v1/payments/deposits/:id`, and `POST /api/v1/payments/deposits/:id/reconcile` (`CREDIT` credits wallet + writes `DEPOSIT_RECONCILED_CREDIT` audit log; `MARK_EXPIRED` marks `EXPIRED` + writes `DEPOSIT_RECONCILED_REJECTED` audit log; re-reconciling an already `VERIFIED_CREDITED` deposit returns `409`); `MANAGER`, `OPERATOR`, and `SUPPORT` receive `403`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test test/payments-core.e2e.spec.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement `deposit.schema.ts`, `payments.types.ts`, `customer-copy.ts` additions, `payments.service.ts`, `payments.controller.ts`, `payments.module.ts`, and wire into `AppModule`**

- In `deposit.schema.ts`, declare optional sparse-indexed fields WITHOUT `default: null`:
  - `@Prop({ type: String, required: false }) providerOrderId?: string;`
  - `@Prop({ type: String, required: false }) providerTxId?: string;`
  - `@Prop({ type: String, required: false, lowercase: true, trim: true }) txHash?: string;`
- Add `observedAmount` (`Decimal128 | null`, default `null`), `providerTimestamp` (`Date | null`, default `null`), `providerMeta` (`Mixed`, default `null`), alongside all canonical Section 3.2 fields and all 6 indexes.
- In `PaymentsService.creditDepositAtomically`, run a MongoDB transaction (with transient retry up to 3 attempts mirroring `OrdersService` / `WalletService`) that atomically updates `deposits` with filter `{ _id: depositId, status: { $ne: DepositStatus.VERIFIED_CREDITED } }`, calls `walletService.credit(..., session)`, and enqueues `CUSTOMER_COPY.depositCredited` post-commit only when `newlyCredited === true`.
- In `PaymentsService.listDeposits`, support `search` (matching `depositCode`, `txHash`, `providerTxId`, `providerOrderId`, `senderAccountId`, or matching user `telegramId`/`username`), `status`, `method`, `exceptionCode`, `userId`, `page`, `limit`, and return `summary: { pending, confirming, exception, verifiedCredited, expired, totalVerifiedUsdt }`.
- In `CUSTOMER_COPY`, update `restricted` wording to `"Your account is currently unable to place orders or deposits."` and add `depositCredited`, `depositException`, `depositRejected` (all escaping dynamic strings via `escapeHtml`).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dsdukan/api test test/payments-core.e2e.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/payments apps/api/src/modules/notifications/customer-copy.ts apps/api/src/app.module.ts apps/api/test/payments-core.e2e.spec.ts
git commit -m "feat(api): add deposits schema, replay locks, atomic credit engine, and payments admin api"
```

---

### Task 3: Binance Pay (Regular Read-Only SAPI) Client, 15–20s Note Auto-Polling (2h Grace) & Order ID + Sender ID 24h Fallback

**Files:**
- Create: `apps/api/src/modules/payments/clients/binance-pay.client.ts`
- Modify: `apps/api/src/modules/payments/payments.service.ts`
- Modify: `apps/api/src/modules/payments/payments.module.ts`
- Test: `apps/api/test/payments-binance.e2e.spec.ts`

**Interfaces:**
- Consumes: `BINANCE_PAY_CLIENT` (`IBinancePayClient`), `SettingsService.getFreshSettings()`, `PaymentsService.{creditDepositAtomically, recordDepositException, expireStaleBinanceDeposits}`
- Produces:
  - `BinancePayClient implements IBinancePayClient`:
    - `isConfigured(): boolean`
    - `signQuery(params: Record<string, string | number>, secret: string): string` (HMAC-SHA256 hex)
    - `fetchRecentTransactions(params: { startTime?: number; endTime?: number; limit?: number }): Promise<BinancePayTransactionRecord[]>` — calls `GET ${baseUrl}/sapi/v1/pay/transactions` with `X-MBX-APIKEY` header; parses `data[]` (`transactionId`, `orderId`, `transactionTime`, `amount`, `currency`, `note`, `payerBinanceId` from `payerInfo?.binanceId`)
  - `PaymentsService.pollBinancePayDeposits(now?: Date): Promise<BinancePollSummary>`
  - `PaymentsService.verifyBinanceFallback(params: { userId: string; depositId?: string; orderId: string; senderBinanceId: string; now?: Date }): Promise<DepositVerificationResult>`

- [ ] **Step 1: Write failing unit & e2e tests in `apps/api/test/payments-binance.e2e.spec.ts`**

Test assertions to pin:
1. `BinancePayClient` HMAC-SHA256 signing matches standard Binance SAPI signature and sends `X-MBX-APIKEY` to `/sapi/v1/pay/transactions` (tested via stubbed `fetch` without live network).
2. `pollBinancePayDeposits()` matches an incoming `USDT` transfer (`amount: "15.25789"`) whose `note` contains `depositCode` (case-insensitive word-boundary match, e.g. `"topup dep-ab12cd thanks"`) within the 2-hour grace window (`120m`), credits exact `15.2578 USDT`, persists `providerTxId`, `providerOrderId`, `senderAccountId`, and sends `depositCredited` notification.
3. Outgoing negative transfers (`amount: "-25.0000"`) with a matching `depositCode` in `note` are strictly ignored (zero credit, zero exception).
4. `PENDING` Binance deposits older than `binanceNoteGraceMinutes` (120m) are transitioned to `EXPIRED` by `pollBinancePayDeposits()` and ignored for note auto-matching.
5. `pollBinancePayDeposits()` records `EXCEPTION (BELOW_MIN_DEPOSIT)` when arrived `USDT < minDepositUsdt` (e.g. `0.5000 < 1.0000`, keeping `creditedAmount: '0.0000'` and `observedAmount: '0.5000'`) and `EXCEPTION (NON_USDT_ASSET)` when `currency !== 'USDT'` (e.g. `'BUSD'`), notifying the user.
6. `verifyBinanceFallback` (forgot note):
   - Accepts send-first transfer (`txTimestamp < deposit.createdAt`, still within 24h `depositLookbackHours`) matching `orderId` + `payerInfo.binanceId`, and credits exact arrived `USDT` once.
   - Rejects hijacked `orderId` when attacker submits wrong `senderBinanceId` -> marks attacker's deposit `EXCEPTION (SENDER_MISMATCH)` **without** claiming `providerOrderId`/`providerTxId`, and then when the real owner subsequently submits the same `orderId` + correct `senderBinanceId`, the real owner's deposit succeeds and credits!
   - Rejects already-claimed `orderId` / `transactionId` (`409 Conflict` / `ALREADY_CLAIMED`, zero second credit).
   - Routes transfers older than `depositLookbackHours` (e.g. 25h ago) with valid sender to `EXCEPTION (EXPIRED_LOOKBACK)` with `observedAmount` populated.
   - Parallel race between `pollBinancePayDeposits()` and `verifyBinanceFallback()` on the same deposit credits strictly once.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test test/payments-binance.e2e.spec.ts`
Expected: FAIL

- [ ] **Step 3: Implement `binance-pay.client.ts`, wire `BINANCE_PAY_CLIENT` in `PaymentsModule`, and implement `pollBinancePayDeposits` & `verifyBinanceFallback` in `PaymentsService`**

- Match `depositCode` in `tx.note` via boundary-safe case-insensitive regex `(^|[^A-Z0-9])<CODE>([^A-Z0-9]|$)` so short codes never substring-collide.
- Strictly skip `parseUsdt(tx.amount).lte(0)` in both note polling and fallback verification.
- In `verifyBinanceFallback`, allow verifying an existing `PENDING`/`EXPIRED` Binance deposit owned by `userId` (or creating a fresh `BINANCE_PAY_RO` deposit if `depositId` is omitted); fetch recent transactions covering up to 30 days (or paged lookback) so transfers older than `depositLookbackHours` are accurately classified as `EXPIRED_LOOKBACK` rather than "not found".
- On `SENDER_MISMATCH`, never set `providerOrderId` or `providerTxId` on the attacker's deposit document (record attempted reference only in `exceptionReason` & `providerMeta`).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dsdukan/api test test/payments-binance.e2e.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/payments/clients/binance-pay.client.ts apps/api/src/modules/payments/payments.service.ts apps/api/src/modules/payments/payments.module.ts apps/api/test/payments-binance.e2e.spec.ts
git commit -m "feat(api): add binance pay read-only sapi client, note auto-poller, and order-id fallback"
```

---

### Task 4: Bybit Pay (Regular Master Read-Only V5) Client & `txID + fromMemberId` 24h Verification

**Files:**
- Create: `apps/api/src/modules/payments/clients/bybit-pay.client.ts`
- Modify: `apps/api/src/modules/payments/payments.service.ts`
- Modify: `apps/api/src/modules/payments/payments.module.ts`
- Test: `apps/api/test/payments-bybit.e2e.spec.ts`

**Interfaces:**
- Consumes: `BYBIT_PAY_CLIENT` (`IBybitPayClient`), `SettingsService.getFreshSettings()`, `PaymentsService.{creditDepositAtomically, recordDepositException}`
- Produces:
  - `BybitPayClient implements IBybitPayClient`:
    - `isConfigured(): boolean`
    - `signV5Get(params: { timestamp: string; apiKey: string; recvWindow: string; queryString: string; secret: string }): string`
    - `queryInternalDepositByTxId(txId: string): Promise<BybitInternalDepositRecord | null>` — calls `GET ${baseUrl}/v5/asset/deposit/query-internal-record?txID=<txId>` with `X-BAPI-API-KEY`, `X-BAPI-TIMESTAMP`, `X-BAPI-RECV-WINDOW`, `X-BAPI-SIGN`; normalizes `createdTime` to epoch ms (`< 1e12` treated as seconds)
  - `PaymentsService.verifyBybitDeposit(params: { userId: string; depositId?: string; senderBybitUid: string; txId: string; now?: Date }): Promise<DepositVerificationResult>`

- [ ] **Step 1: Write failing unit & e2e tests in `apps/api/test/payments-bybit.e2e.spec.ts`**

Test assertions to pin:
1. `BybitPayClient` signs `timestamp + apiKey + recvWindow + queryString` with HMAC-SHA256 hex and passes all 4 `X-BAPI-*` headers to `/v5/asset/deposit/query-internal-record?txID=...` (via stubbed `fetch`).
2. Happy path (including send-first `createdTime < deposit.createdAt` within 24h): `status === 2`, `coin === 'USDT'`, matching `fromMemberId`, `amount: '22.75009'` -> credits exact `22.7500 USDT`, persists `providerTxId: txId`, `senderAccountId: fromMemberId`, enqueues `depositCredited`.
3. Replay attack: second user submitting the already-credited `txID` (even with the same `fromMemberId`) is rejected with `ALREADY_CLAIMED` (`409` / zero credit).
4. Hijacked screenshot (`SENDER_MISMATCH`): attacker submits real `txID` with wrong `senderBybitUid` -> marks attacker deposit `EXCEPTION (SENDER_MISMATCH)` **without** writing `providerTxId`; real owner then submits same `txID` + true `fromMemberId` and succeeds!
5. Processing transfer (`status === 1`) keeps deposit `PENDING` and returns non-terminal `PROCESSING` result without creating an exception; failed transfer (`status === 3`) returns clear rejection without crediting.
6. `coin !== 'USDT'` -> `EXCEPTION (NON_USDT_ASSET)`; `amount < minDepositUsdt` -> `EXCEPTION (BELOW_MIN_DEPOSIT)` with `observedAmount`; `createdTime` older than `depositLookbackHours` (e.g., 26h) -> `EXCEPTION (EXPIRED_LOOKBACK)` with `observedAmount`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test test/payments-bybit.e2e.spec.ts`
Expected: FAIL

- [ ] **Step 3: Implement `bybit-pay.client.ts`, wire `BYBIT_PAY_CLIENT` in `PaymentsModule`, and implement `verifyBybitDeposit` in `PaymentsService`**

- Verify `retCode === 0` from Bybit V5 JSON response; throw upstream error on non-zero `retCode` or HTTP error.
- Match exact `row.txID === txId.trim()`.
- Check replay lock (`providerTxId`) before mutating; enforce `fromMemberId` check before claiming `providerTxId` so `SENDER_MISMATCH` never locks out the legitimate owner.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dsdukan/api test test/payments-bybit.e2e.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/payments/clients/bybit-pay.client.ts apps/api/src/modules/payments/payments.service.ts apps/api/src/modules/payments/payments.module.ts apps/api/test/payments-bybit.e2e.spec.ts
git commit -m "feat(api): add bybit master read-only v5 client and txid plus sender uid verifier"
```

---

### Task 5: BEP-20 (BSC `USDT`) RPC Failover Client, `ethers` v6 ABI Verifier (`>= 15` Confs), Queue Transport & Standalone `PaymentsWorker` (`worker.ts`)

**Files:**
- Create: `apps/api/src/modules/payments/clients/bsc-rpc.client.ts`
- Create: `apps/api/src/modules/payments/payments-queue.service.ts`
- Create: `apps/api/src/modules/payments/payments.worker.ts`
- Modify: `apps/api/src/modules/payments/payments.service.ts`
- Modify: `apps/api/src/modules/payments/payments.module.ts`
- Modify: `apps/api/src/worker.module.ts`
- Test: `apps/api/test/payments-bep20.e2e.spec.ts`

**Interfaces:**
- Consumes: `BSC_USDT_CONTRACT`, `BSC_MIN_CONFIRMATIONS`, `ERC20_TRANSFER_TOPIC` (`@dsdukan/shared`); `ethers` (`Interface`, `formatUnits`); `SettingsService.getFreshSettings()`; `PaymentsService.{pollBinancePayDeposits, creditDepositAtomically, recordDepositException}`
- Produces:
  - `BscRpcClient implements IBscRpcClient`:
    - `getTransactionReceipt(txHash: string): Promise<BscTxReceipt | null>`
    - `getLatestBlockNumber(): Promise<number>`
    - `getBlockTimestampMs(blockNumber: number): Promise<number>`
    - `decodeUsdtTransfersTo(receipt: BscTxReceipt, receivingAddress: string): { usdtTotal: string; nonUsdtContracts: string[]; senderAddress: string | null }` (uses `ethers.Interface(['event Transfer(address indexed from, address indexed to, uint256 value)'])`, sums matching BSC-USD logs via `BigInt`, formats 18 decimals via `formatUnits` + `roundDownUsdt4`)
  - `PaymentsQueueService` + `InMemoryPaymentsQueueTransport` (test) + `BullMqPaymentsQueueTransport` (dev/prod) for `payments-bep20` (`enqueueBep20Verification(depositId, delayMs?)`)
  - `PaymentsWorker` (`OnModuleInit` / `OnModuleDestroy`, no-op workers when `NODE_ENV === 'test'`):
    - Registers BullMQ repeatable job on `payments-poll` every `BINANCE_POLL_INTERVAL_MS` (default `15000`, clamped to `15000..20000` in non-test) calling `paymentsService.pollBinancePayDeposits()`
    - Consumes `payments-bep20` calling `paymentsService.verifyBep20Deposit(job.data.depositId)` and scheduling a `15000ms` delayed re-check when result is `CONFIRMING`
  - `PaymentsService.submitBep20TxHash(params: { userId: string; depositId: string; txHash: string }): Promise<DepositView>`
  - `PaymentsService.verifyBep20Deposit(depositId: string, now?: Date): Promise<DepositVerificationResult>`
  - `PaymentsService.recheckDeposit(id: string, actor: AuditActorMeta): Promise<DepositDetailView>` (invokes `verifyBep20Deposit` for BEP-20 deposits with `txHash`, or `pollBinancePayDeposits` for pending Binance deposits)

- [ ] **Step 1: Write failing unit, worker-DI, and e2e tests in `apps/api/test/payments-bep20.e2e.spec.ts`**

Test assertions to pin:
1. `BscRpcClient` transparently fails over from `BSC_RPC_PRIMARY_URL` (HTTP 503 / timeout) to `BSC_RPC_FALLBACK_URLS[0]` and succeeds; throws cleanly if all endpoints fail.
2. `decodeUsdtTransfersTo` decodes real ABI-encoded `Transfer(from, to, value)` logs via `ethers` v6: sums two `Transfer` logs (`10.123456` + `4.87659` in 18-decimal wei) to `15.0000` (`roundDownUsdt4`), ignores logs sent to other addresses, and detects non-USDT token contract transfers to `receivingAddress`.
3. `submitBep20TxHash` normalizes mixed-case `txHash` to lowercase, locks `txHash` on the deposit, transitions `PENDING -> CONFIRMING`, enqueues a `payments-bep20` job, and rejects any second user submitting the same `txHash` in different letter casing (`409` replay lock).
4. `verifyBep20Deposit`:
   - Confirmations `< 15` (e.g. `txBlock = 1000`, `latestBlock = 1013` -> `14` confirmations): updates `blockNumber = 1000`, `confirmations = 14`, stays `CONFIRMING`, enqueues delayed recheck, zero wallet credit.
   - Confirmations `>= 15` (`latestBlock = 1014` -> `15` confirmations) & block timestamp within 24h (including send-first `blockTime < deposit.createdAt`): transitions `CONFIRMING -> VERIFIED_CREDITED`, credits exact arrived `USDT`, enqueues `depositCredited`.
   - Reverted tx (`receipt.status === 0`) -> `EXCEPTION (OTHER)` with clear reason.
   - Wrong token contract transfer to `receivingAddress` -> `EXCEPTION (NON_USDT_ASSET)` storing observed `tokenContract`.
   - Arrived `USDT < minDepositUsdt` -> `EXCEPTION (BELOW_MIN_DEPOSIT)` storing `observedAmount`.
   - Block timestamp `> depositLookbackHours` (e.g. 25h old) -> `EXCEPTION (EXPIRED_LOOKBACK)` storing `observedAmount`.
5. `WorkerModule` compilation check (`Test.createTestingModule({ imports: [WorkerModule] }).compile()` with `REDIS_CLIENT` overridden to `ioredis-mock`) succeeds with zero missing DI dependencies, confirming `dist/worker.js` boots cleanly with `NotificationsWorker` and `PaymentsWorker`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test test/payments-bep20.e2e.spec.ts`
Expected: FAIL

- [ ] **Step 3: Implement `bsc-rpc.client.ts`, `payments-queue.service.ts`, `payments.worker.ts`, update `payments.service.ts`, `payments.module.ts`, and `worker.module.ts`**

- Use `ethers.Interface(['event Transfer(address indexed from, address indexed to, uint256 value)'])` and `formatUnits(totalRaw, 18)` + `roundDownUsdt4` (never `Number(raw) / 1e18`).
- Compute confirmations strictly as `latestBlock >= receiptBlock ? latestBlock - receiptBlock + 1 : 0`.
- In `WorkerModule`, import `AuditModule`, `StaffModule`, `AuthModule`, `SettingsModule`, `UsersModule`, `WalletModule`, `PaymentsModule` alongside existing `CryptoModule`, `RedisModule`, `NotificationsModule`, and provide/export `NotificationsWorker` and `PaymentsWorker`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dsdukan/api test test/payments-bep20.e2e.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/payments apps/api/src/worker.module.ts apps/api/test/payments-bep20.e2e.spec.ts
git commit -m "feat(api): add bep20 bsc rpc failover verifier, payments queue, and worker integration"
```

---

### Task 6: Main Customer Bot `[💳 Top Up Wallet]` & Deposit History FSM Flows

**Files:**
- Modify: `apps/api/src/modules/bots/customer-bot/customer-bot.context.ts`
- Modify: `apps/api/src/modules/bots/customer-bot/customer-bot.module.ts`
- Modify: `apps/api/src/modules/bots/customer-bot/customer-bot.service.ts`
- Modify: `apps/api/src/modules/bots/customer-bot/customer-bot.handlers.ts`
- Modify: `apps/api/test/customer-bot.e2e.spec.ts:620-637`
- Create: `apps/api/test/customer-bot-topup.e2e.spec.ts`

**Interfaces:**
- Consumes: `PaymentsService.{createDepositIntent, verifyBinanceFallback, verifyBybitDeposit, submitBep20TxHash, listUserDeposits}`, `SettingsService.getFreshSettings()`
- Produces (`customer-bot.context.ts`):
  - `CustomerFlowStep` extended with `'TOPUP_BINANCE_ORDER_ID' | 'TOPUP_BINANCE_SENDER_ID' | 'TOPUP_BYBIT_SENDER_UID' | 'TOPUP_BYBIT_TX_ID' | 'TOPUP_BEP20_TX_HASH'`
  - `PendingDepositDraft`: `{ depositId: string; method: DepositMethod; orderId?: string; senderAccountId?: string }`
  - `CustomerSessionData.pendingDeposit: PendingDepositDraft | null`
- Produces (`customer-bot.handlers.ts` callbacks):
  - `topup:home` (and legacy alias `topup:coming_soon` routed to `topup:home`)
  - `topup:method:<BINANCE_PAY_RO|BYBIT_PAY_RO|BEP20_USDT>`
  - `topup:binance:fallback:<depositId>`
  - `topup:bybit:submit:<depositId>`
  - `topup:bep20:submit:<depositId>`
  - `topup:cancel`
  - `wallet:deposits:<page>`

- [ ] **Step 1: Write failing e2e tests in `apps/api/test/customer-bot-topup.e2e.spec.ts` and update shortfall expectation in `apps/api/test/customer-bot.e2e.spec.ts`**

Test assertions to pin in `customer-bot-topup.e2e.spec.ts`:
1. Home menu, Wallet home, and Shortfall screen expose `[💳 Top Up Wallet]` (`topup:home`); Wallet home also exposes `[📜 Deposit History]` (`wallet:deposits:1`).
2. `topup:home` displays current balance, `minDepositUsdt`, and only the gateways configured in `system_settings` (`binancePayId`, `bybitUid`, `bep20ReceivingAddress`).
3. Binance Pay flow: tapping `topup:method:BINANCE_PAY_RO` creates a `PENDING` deposit showing `binancePayId`, unique `DEP-...` note code, 2h grace notice, and `[🔎 Verify by Order ID]`. Running the 2-step fallback FSM (enter Order ID -> enter Sender Binance ID) verifies via mocked `BINANCE_PAY_CLIENT`, credits wallet, and displays updated `USDT` balance.
4. Bybit Pay flow: tapping `topup:method:BYBIT_PAY_RO` displays `bybitUid` and `[✅ I've Sent — Submit TxID]`. Running the 2-step FSM (enter Sender Bybit UID -> enter TxID) verifies via mocked `BYBIT_PAY_CLIENT`, credits wallet, and updates Deposit History (`wallet:deposits:1`).
5. BEP-20 flow: tapping `topup:method:BEP20_USDT` displays `bep20ReceivingAddress`, `BSC (BEP-20)`, `USDT`, `15` confirmations, and `[🔗 Submit TxHash]`. Submitting an invalid hash re-prompts inline without losing session; submitting a valid `0x...` 64-hex hash transitions deposit to `CONFIRMING` and shows confirmation status; submitting a duplicate hash shows an already-claimed message.
6. `RESTRICTED`/`BLOCKED` user or `maintenanceMode === true` is blocked from creating deposits or submitting verification details with clear notice.

Update `apps/api/test/customer-bot.e2e.spec.ts:625-636` to assert `topup:home` on shortfall and that tapping `topup:home` renders the live Wallet Top Up screen.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test test/customer-bot-topup.e2e.spec.ts`
Expected: FAIL

- [ ] **Step 3: Implement Customer Bot top-up FSM and deposit history handlers**

- Import `PaymentsModule` in `CustomerBotModule` and inject `PaymentsService` in `CustomerBotService` -> `registerCustomerBotHandlers`.
- Extend `createInitialCustomerSession()` with `pendingDeposit: null`; clear `pendingDeposit` on `resetSession(ctx)` and `topup:cancel`.
- Guard all `topup:*` mutation actions with `guardCanDeposit` (`ACTIVE` status only) and `guardStoreOpen` (`!maintenanceMode`).
- Format Deposit History (`wallet:deposits:<page>`, 5 per page) showing `depositCode`, method label, status badge emoji, `creditedAmount` (or `observedAmount` when `EXCEPTION`), `exceptionCode`, and quick resume action button on `PENDING` deposits.

- [ ] **Step 4: Run tests to verify it passes**

Run: `pnpm --filter @dsdukan/api test test/customer-bot-topup.e2e.spec.ts test/customer-bot.e2e.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/bots/customer-bot apps/api/test/customer-bot-topup.e2e.spec.ts apps/api/test/customer-bot.e2e.spec.ts
git commit -m "feat(api): add main customer bot top-up wallet flows and deposit history fsm"
```

---

### Task 7: Admin Payment & Exception Console (`/payments`) UI, Navigation, Audit Module Filter & Verification Gate 3

**Files:**
- Modify: `apps/admin/src/lib/nav-items.ts`
- Modify: `apps/admin/src/app/(dashboard)/overview/page.tsx`
- Modify: `apps/admin/src/app/(dashboard)/audit-logs/page.tsx`
- Create: `apps/admin/src/components/payments/deposit-detail-drawer.tsx`
- Create: `apps/admin/src/components/payments/reconcile-deposit-modal.tsx`
- Create: `apps/admin/src/app/(dashboard)/payments/page.tsx`
- Modify: `apps/admin/test/rbac-sidebar.spec.tsx`
- Create: `apps/admin/test/payments-page.spec.tsx`
- Create: `apps/api/test/phase3-gate.e2e.spec.ts`

**Interfaces:**
- Consumes (`apps/api` REST):
  - `GET /api/v1/payments/deposits?search=&status=&method=&exceptionCode=&page=&limit=`
  - `GET /api/v1/payments/deposits/:id`
  - `POST /api/v1/payments/deposits/:id/reconcile` (`ReconcileDepositDto`)
  - `POST /api/v1/payments/deposits/:id/recheck`
- Produces (`apps/admin`):
  - `NAV_ITEMS` entry: `{ label: 'Payments', href: '/payments', permission: Permission.PAYMENTS_VIEW, icon: CreditCard }`
  - `OverviewPage` RBAC-gated quick action for `/payments` (`Permission.PAYMENTS_VIEW`)
  - `/audit-logs` module filter option `<option value="payments">payments</option>`
  - `/payments` page (`PaymentsPage`), `DepositDetailDrawer` (`escapeDisabled` prop), `ReconcileDepositModal` (`CREDIT` & `MARK_EXPIRED`)

- [ ] **Step 1: Write failing Admin UI tests (`apps/admin/test/payments-page.spec.tsx`, updated `apps/admin/test/rbac-sidebar.spec.tsx`) and Gate 3 E2E test (`apps/api/test/phase3-gate.e2e.spec.ts`)**

Test assertions to pin:
1. `rbac-sidebar.spec.tsx`: `Payments` nav link appears for `SUPER_ADMIN` and `FINANCE`, and is hidden for `MANAGER`, `OPERATOR`, and `SUPPORT`; `/overview` shows the Payments quick action for `FINANCE`/`SUPER_ADMIN` and hides it for `OPERATOR`/`MANAGER`.
2. `payments-page.spec.tsx`:
   - Denies access (`AccessDenied`) to staff without `Permission.PAYMENTS_VIEW` (e.g. `MANAGER`).
   - Renders KPI summary strip, filter controls, Exceptions Only quick toggle, deposits table with monospace `USDT` amounts, exception badges (`BELOW_MIN_DEPOSIT`, `EXPIRED_LOOKBACK`, `NON_USDT_ASSET`, `SENDER_MISMATCH`), and `https://bscscan.com/tx/<txHash>` link for `BEP20_USDT` rows.
   - Clicking `Inspect` opens `DepositDetailDrawer` displaying full gateway/blockchain metadata (`confirmations`, `blockNumber`, `senderAccountId`, `providerTxId`, `observedAmount`, `exceptionReason`); pressing `Escape` while `ReconcileDepositModal` is open closes only the modal (drawer stays open via `escapeDisabled`).
   - Submitting `ReconcileDepositModal` (`CREDIT` pre-filled with `observedAmount` + mandatory note, and `MARK_EXPIRED` + mandatory note) posts exact payload to `/api/v1/payments/deposits/:id/reconcile` and invalidates deposit queries; clicking `Recheck` calls `POST /api/v1/payments/deposits/:id/recheck`.
3. `apps/api/test/phase3-gate.e2e.spec.ts` (Verification Gate 3 full journey):
   - Admin (`SUPER_ADMIN`) configures `binancePayId`, `bybitUid`, `bep20ReceivingAddress`, `minDepositUsdt = '1.0000'`, `binanceNoteGraceMinutes = 120`, `depositLookbackHours = 24`.
   - Customer A completes Binance Pay note auto-poll deposit (`12.34569 USDT` -> exact `12.3456 USDT` credited once) and uses balance to buy an `AUTO_STOCK` item.
   - Customer B forgets note, completes Binance Pay Order ID + Sender Binance ID send-first fallback (`5.0000 USDT`); attacker hijacking the same Order ID with wrong sender gets `SENDER_MISMATCH` without blocking, and replay attempt gets rejected.
   - Customer C completes Bybit V5 `txID + fromMemberId` deposit (`8.5000 USDT`); replay rejected.
   - Customer D submits BEP-20 `txHash` (mixed-case): stays `CONFIRMING` at 14 confs, auto-credits exact arrived `USDT` at 15 confs (`20.0000 USDT`); mixed-case replay by Customer A rejected.
   - `BELOW_MIN_DEPOSIT` (`0.4000 USDT`) and `EXPIRED_LOOKBACK` (`30.0000 USDT` 25h old) surface as `EXCEPTION` via `GET /api/v1/payments/deposits?status=EXCEPTION`; `FINANCE` reconciles `EXPIRED_LOOKBACK` via `POST /api/v1/payments/deposits/:id/reconcile` (`CREDIT` -> wallet credited + `DEPOSIT_RECONCILED_CREDIT` audit log) and dismisses an invalid `NON_USDT_ASSET` via `MARK_EXPIRED`, while `MANAGER` gets `403`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @dsdukan/admin test test/payments-page.spec.tsx test/rbac-sidebar.spec.tsx` and `pnpm --filter @dsdukan/api test test/phase3-gate.e2e.spec.ts`
Expected: FAIL

- [ ] **Step 3: Implement Admin `/payments` UI, nav/overview/audit updates, and fix any integration gaps**

- Strictly adhere to Dark Midnight Obsidian (`bg-surface`, `bg-[#0B1120]`, `border-border`, `text-ink`, `text-muted`, emerald/cyan/amber/rose accents, `font-mono tabular-nums`, zero `bg-white` or light-only classes).
- Wire `escapeDisabled={Boolean(reconcileTarget)}` on `DepositDetailDrawer`.

- [ ] **Step 4: Run full Verification Gate 3 across the entire monorepo**

Run:
- `pnpm build` (verify `apps/api/dist/worker.js` and `apps/admin` `/payments` route build cleanly)
- `pnpm typecheck`
- `pnpm lint`
- `pnpm --filter @dsdukan/shared test`
- `pnpm --filter @dsdukan/admin test`
- `pnpm --filter @dsdukan/api test` (run outside sandbox if `MongoMemoryReplSet` hits `EPERM 127.0.0.1`)
Expected: All builds, typechecks, lint checks, and every test suite PASS with zero failures.

- [ ] **Step 5: Commit**

```bash
git add apps/admin/src/lib/nav-items.ts apps/admin/src/app/\(dashboard\)/overview/page.tsx apps/admin/src/app/\(dashboard\)/audit-logs/page.tsx apps/admin/src/app/\(dashboard\)/payments/page.tsx apps/admin/src/components/payments apps/admin/test/payments-page.spec.tsx apps/admin/test/rbac-sidebar.spec.tsx apps/api/test/phase3-gate.e2e.spec.ts
git commit -m "feat(admin): add payments reconciliation console and pass phase 3 verification gate"
```
