# Master Engineering Roadmap Index

**Canonical Spec:** [`Project Plan.md`](../../../Project%20Plan.md)  
**Architecture:** `pnpm` + Turborepo Monorepo (`apps/api`, `apps/admin`, `packages/shared`, `infra/`) · NestJS 11 (Fastify) + BullMQ Worker · Next.js 15 (App Router) · MongoDB 7+ Replica Set (`rs0`) · Redis 7+  
**Execution Strategy:** Sequential per-phase Superpowers TDD plans — each phase ends with an explicit Verification Gate before authoring the next phase's detailed plan.

---

## Phase Index

| Phase | Target Days | Plan Document | Status | Verification Gate |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 1: Foundation, Auth, RBAC, Settings & Catalog** | Days 1–4 | [`2026-12-04-phase-1-foundation-auth-catalog.md`](./2026-12-04-phase-1-foundation-auth-catalog.md) | **Complete (`64ef8a8` · Gate 1 Passed)** | Gate 1: Auth/RBAC e2e + replay/deactivation checks pass; Admin `/catalog`, `/staff`, `/audit-logs`, `/settings` work via first-party `/api/v1/*` proxy; 24-line gaming taxonomy seeded with `Decimal128` USDT math. |
| **Phase 2: Main Customer Bot, Wallet, 1% Referrals & Multi-Qty Stock** | Days 5–9 | [`2026-12-04-phase-2-customer-bot-wallet-stock.md`](./2026-12-04-phase-2-customer-bot-wallet-stock.md) | **Complete (`43f6eb6` · Gate 2 Passed)** | Gate 2: `/start` wallet provisioning + referral attribution -> Admin stock upload -> Customer `2x` `AUTO_STOCK` purchase -> instant delivery -> 1% referral credit -> full & item-level partial refund (`INVALID` stock + proportional clawback) + concurrency race tests pass. |
| **Phase 3: Read-Only & On-Chain Top-Up Gateways** | Days 10–14 | [`2026-12-05-phase-3-readonly-crypto-gateways.md`](./2026-12-05-phase-3-readonly-crypto-gateways.md) | **Complete (`8208890` · Gate 3 Passed)** | Gate 3: Binance Pay RO (15–20s poll with 2h grace + Order ID/Sender ID 24h fallback), Bybit V5 RO (`txID + fromMemberId` 24h), and BEP-20 BSC (`>= 15` confs, 24h) credit exact `USDT` once; `BELOW_MIN_DEPOSIT`, `EXPIRED_LOOKBACK`, and replay attempts handled cleanly on `/payments`. |
| **Phase 4: Multi-Order-Bot Group Fulfillment, `AUTO_API` & Support** | Days 15–17 | [`2026-12-05-phase-4-multi-order-bots-api-support.md`](./2026-12-05-phase-4-multi-order-bots-api-support.md) | **Complete (Gate 4 Passed)** | Gate 4: `>= 2` Order Bots + `>= 2` Fulfillment Groups synced via Redis Pub/Sub; exclusive `[Claim Order]` lock; `403` DM handshake; private DM OTP relay with SLA pause; `[Fail & Refund]` cap & `REJECTED_NO_REFUND`; `AUTO_API` Mock/Sandbox PUBG & Free Fire BD + 24h credential purge; multi-turn `/support` + media stream proxy. |
| **Phase 5: Reports, Security Hardening & Production Deployment** | Days 18–20 | [`2026-12-05-phase-5-reports-hardening-deploy.md`](./2026-12-05-phase-5-reports-hardening-deploy.md) | **Complete (Gate 5 Passed)** | Gate 5: 7 aggregation reports + CSV export, `/overview` KPIs & charts, full security & concurrency audit, encrypted `mongodump --oplog` backup/restore drill, Traefik single-domain production compose ready for VPS `/health`. |

---

## Cross-Phase Interface Contracts Locked in Phase 1

1. **`@dsdukan/shared` (`packages/shared`)** exports canonical enums (`StaffRole`, `Permission`, `UserStatus`, `ProductType`, `FulfillmentMode`, `OrderStatus`, `DepositMethod`, `DepositStatus`, `DepositExceptionCode`, `TicketTopic`, `TicketStatus`), `ROLE_PERMISSIONS`, `hasPermission()`, strict 4-decimal `USDT` math (`parseUsdt`, `formatUsdt4`, `roundDownUsdt4`, `multiplyUsdt`), and Zod DTO schemas consumed identically by `apps/api` and `apps/admin`.
2. **`apps/api` Common Layer** establishes `AesGcmService` (`v1:<iv>:<tag>:<cipher>`), `toDecimal128` / `fromDecimal128`, `ReplicaSetCheckService`, `AuditService.record(..., session?)`, `JwtCookieAuthGuard`, `PermissionsGuard`, and `SettingsService.getSettings()` so Phases 2–5 plug directly into existing transaction, encryption, RBAC, and audit primitives.
3. **`apps/admin` Shell & Proxy** establishes `/api/v1/[...path]` first-party cookie proxying, `AuthProvider` / `usePermissions()`, TanStack Query/Table patterns, and RBAC-filtered navigation ready to mount `/users`, `/stock`, `/orders`, `/payments`, `/fulfillment-groups`, `/support`, `/reports`, and `/overview` without auth/layout refactoring.
