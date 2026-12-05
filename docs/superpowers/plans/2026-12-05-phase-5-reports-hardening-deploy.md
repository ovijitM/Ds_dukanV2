# Phase 5: Reports, Executive Overview, Security Hardening & Production Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the complete executive analytics and production readiness layer: all 7 MongoDB aggregation reports + formula-safe CSV exports (`orders`, `sales_margin`, `deposits`, `wallet_transactions`, `product_performance`, `fulfillment_sla`, `audit_logs`) with strict `Order.unitCostPrice` snapshot accounting, Admin `/reports` console and Recharts-powered live `/overview` KPIs & Sales-vs-Deposits charts, Fastify security hardening (`@fastify/helmet`, Redis-backed `@fastify/rate-limit`, secret-scrubbed `@sentry/node`, Redis-throttled `OpsAlertsService`, `WorkerHeartbeatService` + expanded `/api/v1/health`), exhaustive RBAC/encryption/concurrency security audit suite, AES-256 + SHA-256 `mongodump --oplog` backup/restore scripts with verified restore drill, non-root multi-stage Dockerfiles (`apps/api/Dockerfile`, `apps/admin/Dockerfile` with `output: 'standalone'`), hardened Traefik `infra/docker-compose.prod.yml`, and `docs/DEPLOYMENT.md` runbook passing Verification Gate 5.

**Architecture:** Extends the NestJS 11 + Next.js 15 + `@dsdukan/shared` monorepo with `apps/api/src/modules/reports/` (querying MongoDB `rs0` collections with `Decimal128` aggregation and `decimal.js` 4-decimal `ROUND_DOWN` post-processing) and `apps/api/src/modules/observability/` (scrubbed Sentry error reporting, Redis-throttled Telegram Ops alerts to `settings.opsAlertChatId`, and worker heartbeat tracking). Orders snapshot `unitCostPrice` at checkout so historical margin reports remain invariant across catalog price edits. Admin `/overview` keeps Phase 1–4 health/inventory/quick-actions intact while adding real KPI cards, Recharts Sales-vs-Deposits charts (`7d` / `14d` / `30d`), and live activity feeds. Deployment packages `api`, `worker`, and standalone `admin` containers behind host Traefik (`infra/docker-compose.prod.yml`) with verified encrypted `mongodump --oplog` backup/restore automation.

**Tech Stack:** Existing Phase 1–4 stack (`NestJS 11`, `Fastify`, `Mongoose 8` `rs0`, `BullMQ`, `ioredis`, `Next.js 15`, `Tailwind CSS`, `TanStack Query v5`, `Zod`, `decimal.js`, `Vitest`) + `@fastify/helmet`, `@fastify/rate-limit`, `@sentry/node` in `apps/api`, `recharts` in `apps/admin`, Docker multi-stage builds, Traefik TLS labels, and `mongodump` / `mongorestore` + `openssl` (`aes-256-cbc -pbkdf2`).

**Spec:** [`Project Plan.md`](../../../Project%20Plan.md) · [`2026-12-04-master-roadmap.md`](./2026-12-04-master-roadmap.md)

## Global Constraints

- Inherit all Phase 1–4 constraints (Node `>= 22`, `pnpm` workspaces, TypeScript `strict: true`, `USDT` strictly via `Decimal128` + `decimal.js` 4-decimal `ROUND_DOWN`, append-only `admin_audit_logs`, English-only v1 copy, never read/print/modify/stage `.env`, keep `ignoreEnvFile: process.env.NODE_ENV === 'test'`, Traefik-only reverse proxy — never reintroduce Caddy).
- **Financial Aggregation Precision:** All revenue, refund, COGS, net margin, deposit, and wallet ledger totals compute exact 4-decimal `USDT` via `Decimal128` / `decimal.js` (`0.0000`, zero JavaScript float accumulation). `Order.unitCostPrice` snapshots `pkg.costPrice` at checkout (falling back to current `package.costPrice` only when absent on pre-Phase-5 orders).
- **Report RBAC & CSV Export Security:** `GET /api/v1/reports/overview` requires `Permission.DASHBOARD_VIEW`. `GET /api/v1/reports/:type` and `GET /api/v1/reports/:type/export.csv` require `Permission.REPORTS_VIEW_EXPORT` (`SUPER_ADMIN`, `MANAGER`, `FINANCE`); when `type === 'audit_logs'`, the controller MUST additionally enforce `Permission.AUDIT_VIEW` (`SUPER_ADMIN` only, returning `403` for `FINANCE`/`MANAGER`). CSV exports apply RFC-4180 quoting plus formula-injection prefix neutralization (`=`, `+`, `-`, `@`, `\t`, `\r`) on untrusted text cells (never altering numeric `USDT` totals) and write `REPORT_EXPORTED` to `admin_audit_logs`.
- **Production Hardening & Zero Secret Leakage:** `@fastify/helmet` headers and Redis-backed `@fastify/rate-limit` apply across API routes (strict bucket on `/api/v1/auth/*`, separate higher bucket on `/webhooks/*` so Telegram bursts never drop webhook delivery; configurable/bypassable in `test` except explicit rate-limit tests). `@sentry/node` only initializes when `SENTRY_DSN` is non-empty and scrubs cookies, `Authorization` headers, `X-Telegram-Bot-Api-Secret-Token`, passwords, and bot/exchange tokens in `beforeSend`. `OpsAlertsService` throttles duplicate alerts per category in Redis and posts cleanly to `settings.opsAlertChatId`.
- **Encrypted Backups & Non-Root Production Containers:** `infra/scripts/backup-mongo.sh` creates `mongodump --oplog --archive --gzip`, encrypts via `openssl enc -aes-256-cbc -pbkdf2 -iter 100000`, generates a `.sha256` checksum manifest, supports optional S3/R2 upload (`aws s3 cp`), and prunes old archives past `BACKUP_RETENTION_DAYS`. `infra/scripts/restore-mongo.sh` verifies `.sha256` before decryption and refuses destructive restore unless `--confirm-restore` is passed. `apps/api/Dockerfile` and `apps/admin/Dockerfile` (`output: 'standalone'`) run as non-root users behind Traefik (`infra/docker-compose.prod.yml`).
- **Admin UI Visual Standard:** `/reports` and upgraded `/overview` (Recharts charts + KPIs + live feeds) MUST follow the Dark Midnight Obsidian (`#090E1A` canvas, `#0C1220` rail, `#111827` surface, `#1F2A3F` border) + Emerald (`#22C55E`) / Cyan (`#06B6D4`) / Violet theme with monospace `.tabular-nums` for `USDT` and zero light-only classes.
- **Test Environment Discipline:** All Vitest suites run offline using `MongoMemoryReplSet`, `ioredis-mock`, and injected mocks for Sentry/OpsAlerts/S3 (`pnpm` 11 single-file runs without `--`; retry `MongoMemoryReplSet` API runs with `BypassSandbox: true` only when `connect EPERM 127.0.0.1` occurs).

## Review Focus

1. **`FINANCE`/`MANAGER` privilege escalation via `audit_logs` report** -> Requesting `GET /api/v1/reports/audit_logs` or `/export.csv` without `Permission.AUDIT_VIEW` MUST return `403 Forbidden`, restricting `audit_logs` strictly to `SUPER_ADMIN` (pinned in **Task 2** & **Task 5**).
2. **CSV formula injection via user-controlled strings** -> Customer usernames, product names, refund reasons, or audit notes starting with `=`, `+`, `-`, `@`, `\t`, or `\r` MUST be neutralized in CSV exports without corrupting signed numeric `USDT` amounts (pinned in **Task 2**).
3. **Retroactive `package.costPrice` mutation & float rounding in margin reports** -> Changing a package's `costPrice` after checkout MUST NOT alter past completed orders' `COGS` / net margin in `sales_margin` or `product_performance`, and multi-decimal totals MUST match `decimal.js` exact `0.0000` sums (pinned in **Task 1** & **Task 2**).
4. **Telegram webhook bursts throttled by global rate limits or Sentry/logs leaking credentials** -> `/webhooks/*` uses a higher dedicated rate-limit bucket distinct from `/api/v1/auth/*`, and Sentry `beforeSend` strips `cookie`, `authorization`, `x-telegram-bot-api-secret-token`, `password`, and bot/exchange tokens (pinned in **Task 4** & **Task 5**).
5. **Corrupted backup archive or accidental overwrite during restore** -> `infra/scripts/restore-mongo.sh` rejects tampered ciphertext on SHA-256 checksum mismatch and aborts without touching MongoDB unless `--confirm-restore` is passed cleanly (pinned in **Task 5**).

---

## File Structure

| Path | Responsibility |
| :--- | :--- |
| `packages/shared/src/schemas/reports.schema.ts`, `packages/shared/src/index.ts` | Canonical `REPORT_TYPES`, `reportTypeSchema`, `reportQuerySchema`, `overviewMetricsQuerySchema`, and TypeScript result/DTO contracts |
| `apps/api/src/modules/orders/schemas/order.schema.ts`, `apps/api/src/modules/orders/orders.service.ts` | Add optional `unitCostPrice?: Types.Decimal128` snapshot on `Order`, persisted at order creation (`pkg.costPrice`) |
| `.env.example` | Document `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`, `AUTH_RATE_LIMIT_MAX`, `WEBHOOK_RATE_LIMIT_MAX`, `BACKUP_ENCRYPTION_KEY`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ENDPOINT`, `BACKUP_RETENTION_DAYS` |
| `apps/api/package.json` | Add `@fastify/helmet`, `@fastify/rate-limit`, `@sentry/node` |
| `apps/api/src/modules/reports/{reports.types,csv.util,reports.service,reports.controller,reports.module}.ts` | Executive overview aggregation (`KPIs`, daily sales/deposit chart series, live feeds), all 7 reports with `Decimal128`/`decimal.js` precision, RFC-4180 formula-safe CSV streaming, RBAC + `audit_logs` guard, and `REPORT_EXPORTED` audit log |
| `apps/admin/package.json` | Add `recharts` |
| `apps/admin/src/lib/nav-items.ts`, `apps/admin/src/app/(dashboard)/{audit-logs,reports,overview}/page.tsx`, `apps/admin/src/components/{reports/report-table,overview/sales-deposits-chart}.tsx` | Mount `/reports` nav (`REPORTS_VIEW_EXPORT`) + `reports` audit filter; build `/reports` 7-report selector + date filters + CSV download; upgrade `/overview` with real KPIs, Recharts charts, and live activity feed |
| `apps/api/src/app.setup.ts`, `apps/api/src/modules/observability/{observability.types,sentry.service,ops-alerts.service,worker-heartbeat.service,observability.module}.ts` | Helmet headers, Redis-backed tiered rate limiter, Sentry scrubbing, Redis-throttled Ops alerts (`settings.opsAlertChatId`), and `worker:heartbeat` tracker |
| `apps/api/src/modules/health/{health.controller,health.module}.ts`, `apps/api/src/app.module.ts`, `apps/api/src/worker.module.ts` | Expand `/api/v1/health` with `customerBot`, `orderBots`, and `worker` heartbeat statuses; mount `ReportsModule` and `ObservabilityModule` |
| `apps/api/test/{phase5-security-load.e2e,backup-scripts,reports.e2e,observability-health.e2e,phase5-gate.e2e}.spec.ts` | Report aggregation + RBAC + CSV security tests, observability/rate-limit/health tests, full security & concurrency load audit, encrypted backup/restore drill tests, and Gate 5 E2E |
| `infra/scripts/{backup-mongo,restore-mongo}.sh`, `.dockerignore`, `apps/api/Dockerfile`, `apps/admin/Dockerfile`, `apps/admin/next.config.ts`, `infra/docker-compose.prod.yml`, `docs/DEPLOYMENT.md` | Encrypted `mongodump --oplog` backup/restore scripts, standalone Next.js & non-root API/Worker Dockerfiles, hardened Traefik compose stack, and VPS deployment & smoke-test guide |

---

### Task 1: `@dsdukan/shared` Report Schemas, `Order.unitCostPrice` Cost Snapshot & `.env.example`

**Files:**
- Create: `packages/shared/src/schemas/reports.schema.ts`
- Modify: `packages/shared/src/index.ts`
- Modify: `.env.example`
- Modify: `apps/api/src/modules/orders/schemas/order.schema.ts:43-55`
- Modify: `apps/api/src/modules/orders/orders.service.ts:660-715`
- Test: `packages/shared/test/phase5-reports-schemas.spec.ts`, `apps/api/test/orders.e2e.spec.ts`

**Interfaces:**
- Consumes (`@dsdukan/shared`): `OrderStatus`, `DepositMethod`, `DepositStatus`, `FulfillmentMode`, `WalletTxType` (`enums.ts`); `objectIdRegex`
- Produces (`@dsdukan/shared`):
  - `REPORT_TYPES = ['orders', 'sales_margin', 'deposits', 'wallet_transactions', 'product_performance', 'fulfillment_sla', 'audit_logs'] as const`
  - `ReportType` (`typeof REPORT_TYPES[number]`)
  - `reportTypeSchema`, `reportQuerySchema` (`{ from?, to?, status?, fulfillmentMode?, method?, txType?, assignedOrderBotId?, module?, page?, limit? }`), `overviewMetricsQuerySchema` (`{ days: 7 | 14 | 30 }`) + inferred DTOs
- Produces (`@dsdukan/api`):
  - `Order.unitCostPrice?: Types.Decimal128` snapshotted from `pkg.costPrice` on order creation.

- [ ] **Step 1: Write failing shared schema tests and `unitCostPrice` snapshot test**

```ts
// packages/shared/test/phase5-reports-schemas.spec.ts
import { describe, expect, it } from 'vitest';
import {
  REPORT_TYPES,
  overviewMetricsQuerySchema,
  reportQuerySchema,
  reportTypeSchema,
} from '../src';

describe('Phase 5 reports Zod schemas', () => {
  it('validates all 7 canonical report types and date-range query filters', () => {
    expect(REPORT_TYPES).toEqual([
      'orders',
      'sales_margin',
      'deposits',
      'wallet_transactions',
      'product_performance',
      'fulfillment_sla',
      'audit_logs',
    ]);
    for (const type of REPORT_TYPES) {
      expect(reportTypeSchema.parse(type)).toBe(type);
    }
    expect(() => reportTypeSchema.parse('unknown_report')).toThrow();

    const parsed = reportQuerySchema.parse({
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-05T23:59:59.999Z',
      page: '2',
      limit: '50',
    });
    expect(parsed.page).toBe(2);
    expect(parsed.limit).toBe(50);
    expect(() =>
      reportQuerySchema.parse({
        from: '2026-12-06T00:00:00.000Z',
        to: '2026-12-01T00:00:00.000Z',
      }),
    ).toThrow();
  });

  it('validates overview chart window days (7, 14, 30)', () => {
    expect(overviewMetricsQuerySchema.parse({}).days).toBe(14);
    expect(overviewMetricsQuerySchema.parse({ days: '30' }).days).toBe(30);
    expect(() => overviewMetricsQuerySchema.parse({ days: '90' })).toThrow();
  });
});
```

Also append an assertion to `apps/api/test/orders.e2e.spec.ts` verifying that creating an order snapshots `pkg.costPrice` onto `orderModel` `unitCostPrice`, and updating `package.costPrice` afterward leaves existing order's `unitCostPrice` unchanged (Review Focus #3).

- [ ] **Step 2: Run tests to verify they fail**

Run:
- `pnpm --filter @dsdukan/shared test test/phase5-reports-schemas.spec.ts`
- `pnpm --filter @dsdukan/api test test/orders.e2e.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `reports.schema.ts`, export in `@dsdukan/shared`, add `Order.unitCostPrice`, and update `.env.example`**

- Create `packages/shared/src/schemas/reports.schema.ts` with `z.coerce.number().int()` for `page`/`limit`/`days`, ISO date strings validated cleanly (`from <= to`), and optional enum filters.
- Re-export `./schemas/reports.schema` in `packages/shared/src/index.ts`.
- Add `@Prop({ type: MongooseSchema.Types.Decimal128, required: false }) unitCostPrice?: Types.Decimal128;` to `Order` schema and persist `unitCostPrice: pkg.costPrice` in `OrdersService` order creation (`AUTO_STOCK`, `AUTO_API`, `MANUAL_GROUP`).
- Append Phase 5 observability/rate-limit/backup vars to `.env.example` (never touch `.env`): `SENTRY_DSN=`, `SENTRY_ENVIRONMENT=production`, `RATE_LIMIT_MAX=120`, `RATE_LIMIT_WINDOW_MS=60000`, `AUTH_RATE_LIMIT_MAX=20`, `WEBHOOK_RATE_LIMIT_MAX=600`, `BACKUP_ENCRYPTION_KEY=`, `BACKUP_S3_BUCKET=`, `BACKUP_S3_ENDPOINT=`, `BACKUP_RETENTION_DAYS=14`.

- [ ] **Step 4: Run tests to verify they pass**

Run:
- `pnpm --filter @dsdukan/shared build && pnpm --filter @dsdukan/shared test`
- `pnpm --filter @dsdukan/api test test/orders.e2e.spec.ts` (retry API run with `BypassSandbox: true` only if `MongoMemoryReplSet` hits `EPERM 127.0.0.1`)
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/schemas/reports.schema.ts packages/shared/src/index.ts packages/shared/test/phase5-reports-schemas.spec.ts apps/api/src/modules/orders/schemas/order.schema.ts apps/api/src/modules/orders/orders.service.ts .env.example apps/api/test/orders.e2e.spec.ts
git commit -m "feat(shared): add phase 5 report schemas, unitCostPrice snapshot, and deployment env vars"
```

---

### Task 2: `reports` Backend Module (Overview Metrics, 7 Aggregation Reports, Formula-Safe CSV Export & RBAC)

**Files:**
- Create: `apps/api/src/modules/reports/reports.types.ts`
- Create: `apps/api/src/modules/reports/csv.util.ts`
- Create: `apps/api/src/modules/reports/reports.service.ts`
- Create: `apps/api/src/modules/reports/reports.controller.ts`
- Create: `apps/api/src/modules/reports/reports.module.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `apps/api/test/reports.e2e.spec.ts`

**Interfaces:**
- Consumes: `Order`, `Deposit`, `WalletTransaction`, `User`, `Category`, `Product`, `Package`, `FulfillmentGroup`, `OrderBot`, `AdminAuditLog`, `AuditService`
- Produces:
  - `escapeCsvCell(value: unknown, options?: { neutralizeFormula?: boolean }): string` & `serializeCsv(headers, rows): string`
  - `ReportsService`:
    - `getOverviewAnalytics(days: 7 | 14 | 30): Promise<OverviewAnalyticsView>` (KPIs: `totalUsers`, `totalOrders`, `completedOrders`, `pendingOrders`, `failedOrders`, `totalDepositsUsdt`, `grossRevenueUsdt`, `refundedUsdt`, `netRevenueUsdt`, `estimatedCogsUsdt`, `netMarginUsdt`; `dailySeries: [{ date, salesUsdt, depositsUsdt, orderCount }]`; `recentActivity`: latest orders/deposits)
    - `getReport(type: ReportType, query: ReportQueryDto): Promise<ReportPageResult>`
    - `exportReportCsv(type: ReportType, query: ReportQueryDto, actor: AuditActorMeta): Promise<{ filename: string; csv: string }>`
  - Endpoints:
    - `GET /api/v1/reports/overview` (`Permission.DASHBOARD_VIEW`)
    - `GET /api/v1/reports/:type` (`Permission.REPORTS_VIEW_EXPORT`, plus `Permission.AUDIT_VIEW` when `type === 'audit_logs'`)
    - `GET /api/v1/reports/:type/export.csv` (`Permission.REPORTS_VIEW_EXPORT`, plus `Permission.AUDIT_VIEW` when `type === 'audit_logs'`; returns `text/csv; charset=utf-8` + `Content-Disposition: attachment; filename="dsdukan-<type>-YYYYMMDD.csv"`)

- [ ] **Step 1: Write failing e2e test `apps/api/test/reports.e2e.spec.ts`**

Test assertions to pin:
1. **All 7 reports & exact `USDT` math (Review Focus #3):** Seeds users, completed/partially-refunded/failed orders across `AUTO_STOCK`, `AUTO_API`, and `MANUAL_GROUP` (with snapshotted `unitCostPrice`, then updates `package.costPrice` afterward to confirm margin calculation uses snapshot!), verified/exception deposits across Binance/Bybit/BEP-20, wallet transactions (including referral clawback), claimed manual orders (`claimedAt`, `slaPausedDurationMs`, `updatedAt`), and audit logs. Asserts exact 4-decimal `Decimal128`/`decimal.js` totals across all 7 report types (`orders`, `sales_margin`, `deposits`, `wallet_transactions`, `product_performance`, `fulfillment_sla`, `audit_logs`) and `GET /api/v1/reports/overview`.
2. **RBAC & `audit_logs` escalation guard (Review Focus #1):**
   - `OPERATOR` & `SUPPORT` get `403` on `/reports/:type` and `/export.csv` (`GET /reports/overview` allowed via `DASHBOARD_VIEW`).
   - `FINANCE` & `MANAGER` succeed on the 6 operational/financial reports, and get `403 Forbidden` on BOTH `GET /api/v1/reports/audit_logs` and `GET /api/v1/reports/audit_logs/export.csv`.
   - `SUPER_ADMIN` succeeds on all 7 including `audit_logs`.
3. **CSV formula injection & audit logging (Review Focus #2):** Exports CSV containing a customer username/note starting with `=CMD|' /C calc'!A0` and `+SUM(A1:A2)` and confirms exported text cells are prefixed (`'=...`, `'+...`) while numeric `USDT` amounts (e.g., `4.7500`) remain plain numeric strings; confirms `admin_audit_logs` records `action: 'REPORT_EXPORTED'`, `module: 'reports'`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test test/reports.e2e.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `csv.util.ts`, `reports.service.ts`, `reports.controller.ts`, `reports.module.ts`, and mount in `AppModule`**

- In `ReportsController`, enforce `if (type === 'audit_logs' && !staff.permissions.includes(Permission.AUDIT_VIEW))` -> `throw new ForbiddenException(...)` alongside `@RequirePermissions(Permission.REPORTS_VIEW_EXPORT)`.
- Compute `netQuantity = order.quantity - order.refundedQuantity`, `cogs = multiplyUsdt(unitCostPrice, netQuantity)`, `netRevenue = subUsdt(totalAmount, refundedAmount)`, `netMargin = subUsdt(netRevenue, cogs)` via `decimal.js` (`usdt.ts` helpers).
- Fill missing days across `[today - (days - 1), today]` with `'0.0000'` in `dailySeries` so Recharts charts render continuous UTC date axes cleanly!

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dsdukan/api test test/reports.e2e.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/reports apps/api/src/app.module.ts apps/api/test/reports.e2e.spec.ts
git commit -m "feat(api): add 7 financial/ops aggregation reports, overview analytics, and formula-safe CSV exports"
```

---

### Task 3: Admin `/reports` Console & Upgraded Executive `/overview` with Recharts Charts

**Files:**
- Modify: `apps/admin/package.json`, `pnpm-lock.yaml`
- Create: `apps/admin/src/app/(dashboard)/reports/page.tsx`
- Create: `apps/admin/src/components/reports/report-table.tsx`
- Create: `apps/admin/src/components/overview/sales-deposits-chart.tsx`
- Modify: `apps/admin/src/app/(dashboard)/overview/page.tsx`
- Modify: `apps/admin/src/lib/nav-items.ts`
- Modify: `apps/admin/src/app/(dashboard)/audit-logs/page.tsx`
- Test: `apps/admin/test/reports-page.spec.tsx`, `apps/admin/test/rbac-sidebar.spec.tsx`, `apps/admin/test/settings-staff-pages.spec.tsx`

**Interfaces:**
- Consumes: `GET /api/v1/reports/overview`, `GET /api/v1/reports/:type`, `GET /api/v1/reports/:type/export.csv`, existing `/health` & `/catalog/*` overview queries
- Produces:
  - `Reports` nav item (`/reports`, `Permission.REPORTS_VIEW_EXPORT`, `BarChart3` icon) + `/overview` Quick Action + `reports` option in `/audit-logs` module `<Select>`
  - `/reports` console (`SUPER_ADMIN`, `MANAGER`, `FINANCE`) with 7 report tabs/cards (hiding `audit_logs` option when `!can(Permission.AUDIT_VIEW)`!), date range filters, summary KPI bar, tabular report rows (Dark Midnight Obsidian + `.tabular-nums`), and `[Export CSV]` download trigger
  - `/overview` upgrade preserving existing Infrastructure/Catalog Snapshot/Quick Operations sections while adding Executive Financial KPIs (`Total Users`, `Total Orders`, `Completed`, `Pending / In Progress`, `Failed / Pending Refund`, `Total Deposits`, `Net Revenue`, `Net Margin`) and `<SalesDepositsChart />` (Recharts `ResponsiveContainer` + `AreaChart` / `BarChart` in Emerald `#22C55E` & Cyan `#06B6D4` with `7d`/`14d`/`30d` selector and live recent activity feed).

- [ ] **Step 1: Install `recharts` in `apps/admin` and write failing Admin Vitest specs (`reports-page.spec.tsx`, `rbac-sidebar.spec.tsx`, `settings-staff-pages.spec.tsx`)**

- Install `recharts` via `pnpm --filter @dsdukan/admin add recharts`.
- Mock `ResizeObserver` in `reports-page.spec.tsx` / `rbac-sidebar.spec.tsx` (`ResponsiveContainer` in `jsdom`).
- Pin tests:
  - `reports-page.spec.tsx`: RBAC (`OPERATOR`/`SUPPORT` see `AccessDenied`; `FINANCE`/`MANAGER` see 6 reports without `audit_logs`; `SUPER_ADMIN` sees all 7 including `audit_logs`), date filtering refetches `/reports/:type?from=...&to=...`, clicking `Export CSV` triggers authenticated fetch/download URL `/api/v1/reports/:type/export.csv?...`, zero light-only CSS classes.
  - `rbac-sidebar.spec.tsx`: Verifies `Reports` nav & overview quick action visible to `FINANCE`, `MANAGER`, `SUPER_ADMIN` and hidden from `OPERATOR`/`SUPPORT`; verifies `/overview` renders live executive KPIs from `/reports/overview` alongside health & quick actions.
  - `settings-staff-pages.spec.tsx`: Verifies `/audit-logs` module `<Select>` includes `reports`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @dsdukan/admin test test/reports-page.spec.tsx test/rbac-sidebar.spec.tsx test/settings-staff-pages.spec.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `/reports`, `<ReportTable />`, `<SalesDepositsChart />`, upgraded `/overview`, `nav-items.ts`, and `/audit-logs` filter**

- Ensure Recharts tooltip & SVG axis styles use Dark Midnight Obsidian palette (`#111827` tooltip card, `#1F2A3F` border, `#94A3B8` tick text, Emerald `#22C55E` Sales, Cyan `#06B6D4` Deposits).
- Use graceful `<SalesDepositsChart />` empty-state fallback when zero data points exist or container width is `0` in `jsdom` (avoids Recharts `width(-1)` console warnings during Vitest runs!).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @dsdukan/admin typecheck && pnpm --filter @dsdukan/admin lint && pnpm --filter @dsdukan/admin test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/admin/package.json pnpm-lock.yaml apps/admin/src/app/\(dashboard\)/reports apps/admin/src/components/reports apps/admin/src/components/overview apps/admin/src/app/\(dashboard\)/overview/page.tsx apps/admin/src/lib/nav-items.ts apps/admin/src/app/\(dashboard\)/audit-logs/page.tsx apps/admin/test/reports-page.spec.tsx apps/admin/test/rbac-sidebar.spec.tsx apps/admin/test/settings-staff-pages.spec.tsx
git commit -m "feat(admin): add /reports console and Recharts executive KPIs on /overview"
```

---

### Task 4: Fastify Security Hardening (`helmet`, Redis `rate-limit`), Scrubbed `SentryService`, `OpsAlertsService` & `WorkerHeartbeatService`

**Files:**
- Modify: `apps/api/package.json`, `pnpm-lock.yaml`
- Create: `apps/api/src/modules/observability/observability.types.ts`
- Create: `apps/api/src/modules/observability/sentry.service.ts`
- Create: `apps/api/src/modules/observability/ops-alerts.service.ts`
- Create: `apps/api/src/modules/observability/worker-heartbeat.service.ts`
- Create: `apps/api/src/modules/observability/observability.module.ts`
- Modify: `apps/api/src/app.setup.ts`
- Modify: `apps/api/src/modules/health/health.controller.ts`, `apps/api/src/modules/health/health.module.ts`
- Modify: `apps/api/src/app.module.ts`, `apps/api/src/worker.module.ts`
- Test: `apps/api/test/observability-health.e2e.spec.ts`

**Interfaces:**
- Consumes: `REDIS_CLIENT`, `SettingsService`, `NotificationsService`, `CustomerBotService` (`@Optional()`), `OrderBotRegistryService` (`@Optional()`)
- Produces:
  - `scrubSensitiveEventData(event)` (exported pure helper + `@sentry/node` `beforeSend` removing `cookie`, `authorization`, `x-telegram-bot-api-secret-token`, bot token patterns `bot\d+:[A-Za-z0-9_-]+`, `password*`, `token*`, `secret*`)
  - `OpsAlertsService.sendAlert({ dedupKey, title, detail, severity })` (Redis `SET NX EX` cooldown + dispatches HTML alert to `settings.opsAlertChatId` via Customer Bot queue)
  - `WorkerHeartbeatService` (publishes `worker:heartbeat` JSON `{ timestamp, hostname }` in Redis every 15s from `WorkerModule` when enabled)
  - `GET /api/v1/health` returns `{ status: 'ok', mongoReplicaSet, redis: 'ok', customerBot: { configured, initialized }, orderBots: { total, active, webhookError }, worker: { status: 'ok' | 'stale' | 'unknown', lastSeenAt } }`
  - `configureApiApp(app)` registers `@fastify/helmet` + Redis-backed `@fastify/rate-limit` (skips `/api/v1/health`, higher `WEBHOOK_RATE_LIMIT_MAX` for `/webhooks/*`, stricter `AUTH_RATE_LIMIT_MAX` for `/api/v1/auth/*`, toggleable in `test` via `ENABLE_RATE_LIMIT_IN_TEST=true`).

- [ ] **Step 1: Install `@fastify/helmet`, `@fastify/rate-limit`, `@sentry/node` in `apps/api` and write failing e2e test `apps/api/test/observability-health.e2e.spec.ts`**

Test assertions to pin:
1. **Helmet headers & tiered rate limit (Review Focus #4):** Responses include `x-content-type-options: nosniff` / `x-frame-options` / `x-dns-prefetch-control`. With `ENABLE_RATE_LIMIT_IN_TEST=true` + small limits (`RATE_LIMIT_MAX=3`, `WEBHOOK_RATE_LIMIT_MAX=10`), normal API calls hit `429` after 3 requests while `/webhooks/telegram/customer` continues succeeding cleanly up to `WEBHOOK_RATE_LIMIT_MAX` and `/api/v1/health` is exempt!
2. **Sentry scrubbing (Review Focus #4):** `scrubSensitiveEventData` strips `cookie`, `authorization`, `x-telegram-bot-api-secret-token`, Telegram `bot123456:ABC...` URLs, and `password`/`token` extras down to `[REDACTED]`.
3. **Ops alerts throttling & Health endpoint:** `OpsAlertsService.sendAlert` dispatches an HTML alert to `settings.opsAlertChatId` and suppresses duplicate `dedupKey` within cooldown window; `GET /api/v1/health` includes `customerBot`, `orderBots`, and `worker` heartbeat (`'ok'` when fresh Redis `worker:heartbeat` exists, `'stale'` when expired).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test test/observability-health.e2e.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `@fastify/helmet`, `@fastify/rate-limit`, `ObservabilityModule`, `WorkerHeartbeatService`, and `HealthController` expansion**

- Check `ENABLE_RATE_LIMIT_IN_TEST === 'true' || config.get('NODE_ENV') !== 'test'` in `app.setup.ts` so existing Phase 1–4 e2e suites don't unexpectedly get throttled on rapid setup/test requests while production & rate-limit specs exercise real Fastify+Redis throttling!
- Wire `ObservabilityModule` into both `AppModule` and `WorkerModule`, keeping `ignoreEnvFile: process.env.NODE_ENV === 'test'`.

- [ ] **Step 4: Run tests to verify they pass**

Run:
- `pnpm --filter @dsdukan/api test test/observability-health.e2e.spec.ts`
- `pnpm --filter @dsdukan/api test test/health-rs.e2e-spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/package.json pnpm-lock.yaml apps/api/src/app.setup.ts apps/api/src/modules/observability apps/api/src/modules/health apps/api/src/app.module.ts apps/api/src/worker.module.ts apps/api/test/observability-health.e2e.spec.ts
git commit -m "feat(api): add helmet, tiered redis rate limiting, sentry scrubbing, ops alerts, and worker heartbeat"
```

---

### Task 5: Security & Concurrency Audit Suite + Encrypted `mongodump --oplog` Backup/Restore Drill

**Files:**
- Create: `apps/api/test/phase5-security-load.e2e.spec.ts`
- Create: `infra/scripts/backup-mongo.sh`
- Create: `infra/scripts/restore-mongo.sh`
- Create: `apps/api/test/backup-scripts.spec.ts`

**Interfaces:**
- Consumes: All Phase 1–5 API controllers/services, `MONGODB_URI`, `BACKUP_ENCRYPTION_KEY`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ENDPOINT`, `BACKUP_RETENTION_DAYS`
- Produces:
  - Executable `infra/scripts/backup-mongo.sh` (`mongodump --uri="$MONGODB_URI" --oplog --archive --gzip` piped into `openssl enc -aes-256-cbc -salt -pbkdf2 -iter 100000 -pass env:BACKUP_ENCRYPTION_KEY`, writes `<file>.enc` + `<file>.enc.sha256`, optional `aws s3 cp` when `BACKUP_S3_BUCKET` is set, prunes backups older than `BACKUP_RETENTION_DAYS`)
  - Executable `infra/scripts/restore-mongo.sh` (requires `--confirm-restore`, verifies `.sha256` integrity before decrypting, decrypts with `openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000`, restores via `mongorestore --uri="$MONGODB_URI" --oplogReplay --archive --gzip --drop`)

- [ ] **Step 1: Write failing `phase5-security-load.e2e.spec.ts` and `backup-scripts.spec.ts`**

Test assertions to pin:
1. `phase5-security-load.e2e.spec.ts`:
   - **Exhaustive 5-role RBAC matrix:** Verifies every protected Admin endpoint across `staff`, `settings`, `audit-logs`, `catalog`, `stock`, `users`, `wallet`, `orders`, `payments`, `order-bots`, `fulfillment-groups`, `support`, and `reports` returns `403` for unauthorized roles (including `FINANCE`/`MANAGER` on `/reports/audit_logs`) and `401` when unauthenticated.
   - **AES-256-GCM at-rest encryption & audit secret redaction audit:** Queries raw MongoDB collections directly (`staff_users`, `order_bots`, `stock_items`, `orders`, `admin_audit_logs`) and asserts zero plaintext passwords, TOTP secrets, bot tokens, webhook secrets, stock secrets, or `isSensitive` customer inputs exist anywhere in plaintext or audit logs.
   - **Webhook secret brute-force / spoof check:** Wrong secrets on `/webhooks/telegram/customer` and `/webhooks/telegram/order-bot/:botId` always fail constant-time check with `401`.
   - **Concurrent wallet/stock/claim stress test:** Parallel checkout + parallel `[Claim Order]` + parallel deposit claims maintain exact non-negative wallet balance (`0` double-spend, `0` double-credit, single winner on exclusive claim lock).
2. `backup-scripts.spec.ts` (Review Focus #5):
   - Verifies `bash -n infra/scripts/backup-mongo.sh` and `bash -n infra/scripts/restore-mongo.sh` exit `0`, plus `--oplog` and `--oplogReplay` flags are present.
   - Executes both scripts in a temp directory with stubbed `mongodump`/`mongorestore` (`PATH` shim emitting deterministic payload & asserting `--oplog` / `--oplogReplay` args): tests full encrypted round-trip (`openssl` AES-256-CBC PBKDF2 + SHA-256), verifies missing `--confirm-restore` aborts with non-zero exit before calling `mongorestore`, and verifies a 1-byte tampered `.enc` archive fails `.sha256` verification without invoking `mongorestore`!

- [ ] **Step 2: Run tests to verify they fail**

Run:
- `pnpm --filter @dsdukan/api test test/backup-scripts.spec.ts`
- `pnpm --filter @dsdukan/api test test/phase5-security-load.e2e.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `infra/scripts/backup-mongo.sh`, `infra/scripts/restore-mongo.sh` (`chmod +x`) and complete `phase5-security-load.e2e.spec.ts`**

- Use `set -euo pipefail`, pass encryption key via `-pass env:BACKUP_ENCRYPTION_KEY` (never CLI args so `ps aux` never reveals the key!), clean up temporary unencrypted streams / pipes securely, and support `--backup-dir` / `--file` overrides cleanly.

- [ ] **Step 4: Run tests to verify they pass**

Run:
- `pnpm --filter @dsdukan/api test test/backup-scripts.spec.ts`
- `pnpm --filter @dsdukan/api test test/phase5-security-load.e2e.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add infra/scripts/backup-mongo.sh infra/scripts/restore-mongo.sh apps/api/test/backup-scripts.spec.ts apps/api/test/phase5-security-load.e2e.spec.ts
git commit -m "feat(security): add RBAC/encryption/concurrency audit tests and encrypted mongodump oplog scripts"
```

---

### Task 6: Production Dockerfiles, Hardened Traefik Compose, VPS Deployment Runbook & Verification Gate 5

**Files:**
- Modify: `apps/admin/next.config.ts`
- Create: `.dockerignore`
- Create: `apps/api/Dockerfile`
- Create: `apps/admin/Dockerfile`
- Modify: `infra/docker-compose.prod.yml`
- Create: `docs/DEPLOYMENT.md`
- Create: `apps/api/test/phase5-gate.e2e.spec.ts`

**Interfaces:**
- Consumes: Monorepo build outputs (`packages/shared/dist`, `apps/api/dist/main.js`, `apps/api/dist/worker.js`, `apps/admin/.next/standalone`), `infra/docker-compose.prod.yml`, `GET /api/v1/health`
- Produces:
  - Non-root multi-stage `apps/api/Dockerfile` (used for both `api` `node dist/main.js` and `worker` `node dist/worker.js` containers) and `apps/admin/Dockerfile` (Next.js `output: 'standalone'`)
  - Hardened `infra/docker-compose.prod.yml` (Traefik-only TLS + edge rate-limit middleware labels, container healthchecks on `api` `/api/v1/health`, `admin`, `mongo` `rs0`, `redis`, `depends_on` health gating, zero Caddy)
  - `docs/DEPLOYMENT.md` covering VPS setup, Traefik external network, `.env` generation, `BOT_MODE=webhook` setup, initial `SUPER_ADMIN` + catalog seed, backup cron + restore drill, and Gate 5 live `/health` smoke verification
  - Comprehensive `apps/api/test/phase5-gate.e2e.spec.ts` verifying full Phase 5 journey (order checkout with `unitCostPrice` snapshot -> refund -> all 7 reports + CSV formula/RBAC -> `/overview` KPIs -> `/api/v1/health` green across `mongoReplicaSet`, `redis`, `customerBot`, `orderBots`, `worker`).

- [ ] **Step 1: Write failing `phase5-gate.e2e.spec.ts` and container config validation test**

Test assertions to pin:
1. Full Phase 5 integration flow: registers `SUPER_ADMIN`, `FINANCE`, `MANAGER`, `OPERATOR`, `SUPPORT`; registers Order Bot + Group; creates `AUTO_STOCK`, `AUTO_API`, and `MANUAL_GROUP` orders (confirming `unitCostPrice` snapshotted), completes & partially refunds orders, runs verified deposit, triggers `worker:heartbeat`, asserts `/api/v1/health` returns `200` with `mongoReplicaSet`, `redis: 'ok'`, `orderBots`, and `worker.status === 'ok'`, verifies `GET /api/v1/reports/overview` totals match `decimal.js` expectations, exports CSV cleanly, and verifies `FINANCE` blocked from `/reports/audit_logs`.
2. Asserts `.dockerignore`, `apps/api/Dockerfile`, `apps/admin/Dockerfile` exist with non-root `USER`, `infra/docker-compose.prod.yml` uses Traefik (zero Caddy references) + healthchecks, and `docs/DEPLOYMENT.md` exists.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test test/phase5-gate.e2e.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `next.config.ts` standalone output, Dockerfiles, `.dockerignore`, hardened `infra/docker-compose.prod.yml`, and `docs/DEPLOYMENT.md`**

- Set `output: 'standalone'` in `apps/admin/next.config.ts`.
- Verify `apps/api/Dockerfile` copies `packages/shared` + `apps/api` cleanly in a pnpm monorepo workspace, builds `@dsdukan/shared` then `@dsdukan/api`, and sets non-root `USER node` (verify `WORKDIR /app/apps/api` so `CMD ["node", "dist/main.js"]` and worker override `["node", "dist/worker.js"]` in `infra/docker-compose.prod.yml` align cleanly!).
- Verify `apps/admin/Dockerfile` builds `@dsdukan/shared` + `@dsdukan/admin` (`next build`), copies `.next/standalone`, `.next/static`, and `public` (if present), and runs as non-root `USER nextjs` on port `3000`.
- Update `infra/docker-compose.prod.yml` `worker.command` cleanly to match `apps/api/Dockerfile` `WORKDIR` (e.g., `["node", "dist/worker.js"]` when `WORKDIR /app/apps/api`), add container healthcheck to `api` (`http://127.0.0.1:4000/api/v1/health`) and `admin`, and ensure zero host ports exposed except via Traefik.
- If `docker` CLI is available locally, run `docker compose -f infra/docker-compose.prod.yml config -q` to validate compose YAML syntax!

- [ ] **Step 4: Run full Verification Gate 5 across the entire monorepo**

Run individually:
1. `rm -rf apps/admin/.next && pnpm build && ls -la apps/api/dist/main.js apps/api/dist/worker.js`
2. `pnpm typecheck`
3. `pnpm lint`
4. `pnpm --filter @dsdukan/shared test`
5. `pnpm --filter @dsdukan/admin test`
6. `pnpm --filter @dsdukan/api test` (sandboxed first; if `MongoMemoryReplSet` hits `connect EPERM 127.0.0.1`, retry ONLY `pnpm --filter @dsdukan/api test` with `BypassSandbox: true`)
Expected: Exit `0` across build (including standalone Next.js `/reports`, `/overview`), typecheck, lint, and all test files with `0` failed and `0` skipped!

- [ ] **Step 5: Commit**

```bash
git add .dockerignore apps/admin/next.config.ts apps/api/Dockerfile apps/admin/Dockerfile infra/docker-compose.prod.yml docs/DEPLOYMENT.md apps/api/test/phase5-gate.e2e.spec.ts
git commit -m "feat(deploy): add production Dockerfiles, hardened Traefik compose, deployment runbook, and pass phase 5 gate"
```
