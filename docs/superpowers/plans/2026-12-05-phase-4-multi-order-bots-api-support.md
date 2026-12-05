# Phase 4: Multi-Order-Bot Group Fulfillment, AUTO_API & Support Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the multi-bot fulfillment engine and customer support platform: dynamic `order_bots` registry (`grammY` instances + constant-time `/webhooks/telegram/order-bot/:botId` + Redis Pub/Sub cross-process sync + per-bot `NotificationsWorker` rate limiting), `fulfillment_groups` routing, `AUTO_API` top-up adapter framework (`pubg_mock` & `freefire_bd_mock` with nickname pre-check, explicit-reject auto-refund, and ambiguous `504` timeout polling/exception handling), `MANUAL_GROUP` Telegram workflow (exclusive compare-and-set `[Claim Order]` lock, `403` deep-link `?start=cred_<orderId>` DM handshake, strict claimer-only controls, cross-bot `[Request OTP / Info]` relay with SLA pause / 10m reminder / 30m cancel, 20m SLA warning, `[Release]`, Manager reassign, and `[Fail & Refund]` operator cap), 24-hour `customerInputsEncrypted` auto-purge cron in `worker.ts`, multi-turn `support_tickets` (`max 3` open tickets/user, Main Customer Bot + authenticated Admin attachment stream proxy + one-way Telegram Staff Support Group Rich Alerts), and Dark Midnight Obsidian Admin `/fulfillment-groups`, `/support`, and upgraded `/orders` & `/catalog` UIs passing Verification Gate 4.

**Architecture:** Extends the NestJS 11 + Next.js 15 + `@dsdukan/shared` monorepo with `apps/api/src/modules/bots/order-bots/`, `apps/api/src/modules/fulfillment/`, and `apps/api/src/modules/support/`. Order Bot tokens and webhook secrets are stored encrypted (`AES-256-GCM`), synced between `API` (`main.ts`) and `Worker` (`worker.ts`) via Redis Pub/Sub (`order-bots:events`) + MongoDB reload, and bound dynamically into `NotificationsWorker` per-bot `tg-notify-<botId>` queues (`< 25 msg/sec`). Unified `OrdersService.createOrder` executes pre-paid ACID wallet debits across `AUTO_STOCK`, `AUTO_API`, and `MANUAL_GROUP` (`quantity = 1`), handing off asynchronous `AUTO_API`, manual SLA/OTP timers, and 24-hour credential purge jobs to `FulfillmentWorker` in `WorkerModule`.

**Tech Stack:** Existing Phase 1–3 stack (`NestJS 11`, `Fastify`, `Mongoose 8` `rs0`, `BullMQ`, `ioredis`, `grammY`, `Next.js 15`, `Tailwind CSS`, `TanStack Query v5`, `Zod`, `decimal.js`, `Vitest`) — zero new npm dependencies required.

**Spec:** [`Project Plan.md`](../../../Project%20Plan.md) · [`2026-12-04-master-roadmap.md`](./2026-12-04-master-roadmap.md)

## Global Constraints

- Inherit all Phase 1–3 constraints (Node `>= 22`, `pnpm` workspaces, TypeScript `strict: true`, `USDT` only via `Decimal128` + `decimal.js` 4-decimal `ROUND_DOWN`, append-only `admin_audit_logs`, English-only v1 copy, never read/print/modify/stage `.env`, keep `ignoreEnvFile: process.env.NODE_ENV === 'test'`, preserve custom emoji `buildEmojiCallbackButton` & HTTP `400` fallback).
- **Multi-Bot Token Security & Isolation:** `order_bots.tokenEncrypted` and `order_bots.webhookSecretEncrypted` are `AES-256-GCM` encrypted and strictly write-only (never returned by REST APIs or logged). `/webhooks/telegram/order-bot/:botId` verifies `X-Telegram-Bot-Api-Secret-Token` in constant time against that bot's decrypted secret. Every callback on an Order Bot verifies both an active whitelisted `staff_users.telegramUserId` (`OPERATOR`, `MANAGER`, `SUPER_ADMIN`) and `order.assignedOrderBotId === botId`. Customers never interact with Order Bots.
- **Pre-Paid Terminal Invariant & Exclusive Lock:** `AUTO_API` and `MANUAL_GROUP` orders enforce `quantity === 1` and wallet-first debit (no unpaid order state). `MANUAL_GROUP` `[Claim Order]` runs atomic compare-and-set (`{ _id, status: QUEUED_MANUAL, claimedByOperatorTelegramId: null }`). Sensitive customer inputs (`isSensitive: true`) are NEVER posted to Telegram groups — decrypted credentials go strictly via private DM from the assigned Order Bot to `claimedByOperatorTelegramId` (with `?start=cred_<orderId>` deep-link `from.id === claimedByOperatorTelegramId` verification on `403`). Normal failures always refund (`<= staff.operatorAutoRefundCap` -> ACID `REFUNDED`, else `FAILED_PENDING_REFUND` requiring `FINANCE`/`MANAGER`/`SUPER_ADMIN`). `REJECTED_NO_REFUND` stays restricted to `SUPER_ADMIN`/`MANAGER`/`FINANCE` with mandatory fraud/TOS reason.
- **24-Hour Credential Auto-Purge:** A daily scheduled job in `FulfillmentWorker` wipes `orders.customerInputsEncrypted = null` and sets `customerInputsPurgedAt` **24 hours after** an order reaches `COMPLETED`, `REFUNDED`, or `REJECTED_NO_REFUND`, while preserving `orders.deliveryDataEncrypted` (delivered codes/accounts).
- **Ambiguous `AUTO_API` Timeout Safety:** Scoped strictly to `PUBG Auto Top-up` (`pubg_mock`) and `Free Fire BD` (`freefire_bd_mock`) deterministic Mock/Sandbox adapters. Nickname pre-check (`supportsNicknameCheck`) blocks explicit `"Player Not Found"` before checkout, while upstream timeout/`5xx` shows an explicit warning banner and allows checkout confirmation. Explicit vendor rejection auto-refunds when `product.autoRefundOnApiReject === true`; ambiguous `504`/network timeouts NEVER auto-refund — hold in `PROCESSING_API`, poll upstream status using `orderCode` idempotency, and escalate unresolved orders to Admin `/orders`.
- **Support Ticket & Media Proxy Security:** Open tickets (`OPEN` + `IN_PROGRESS`) per user are capped at `settings.maxOpenTicketsPerUser` (default `3`). Attachments store Telegram metadata (`telegramFileId`, `mimeType`, `fileName`, `mediaType: 'PHOTO' | 'DOCUMENT'`) and stream exclusively via `GET /api/v1/support/tickets/:id/attachments/:fileId` (`SUPPORT_MANAGE`) with ownership validation (`fileId` must exist inside ticket `:id`), `AbortSignal.timeout(TELEGRAM_API_TIMEOUT_MS)`, and zero `CUSTOMER_BOT_TOKEN` leakage.
- **Admin UI Visual Standard & RBAC:** All `/fulfillment-groups`, `/support`, and updated `/orders`/`/catalog` UIs MUST follow the Dark Midnight Obsidian (`#090E1A` canvas, `#0C1220` rail, `#111827` surface, `#1F2A3F` border) + Emerald (`#22C55E`) theme and `components/ui/*` primitives with `escapeDisabled` on drawers hosting child modals. Exact RBAC: `ORDER_BOTS_MANAGE` & `FULFILLMENT_GROUPS_MANAGE` (`SUPER_ADMIN`, `MANAGER`); `ORDERS_FORCE_REASSIGN` (`SUPER_ADMIN`, `MANAGER`); `ORDERS_FULFILL_MANUAL` (`SUPER_ADMIN`, `MANAGER`, `OPERATOR`); `SUPPORT_MANAGE` (`SUPER_ADMIN`, `MANAGER`, `SUPPORT`).
- **Test Environment Discipline:** All unit, Admin UI, and `MongoMemoryReplSet` e2e tests run deterministically offline via injected test doubles (`ORDER_BOT_TELEGRAM_CLIENT`, `TOPUP_PROVIDER_ADAPTERS`, `FULFILLMENT_QUEUE_TRANSPORT`, `SUPPORT_MEDIA_FETCHER`, `InMemoryNotificationTransport`, `ioredis-mock`). Note: `pnpm` 11 passes single Vitest files without `--`.

## Review Focus

1. **Cross-bot webhook spoofing & wrong-bot callback execution** -> Sending Order Bot B's secret to `/webhooks/telegram/order-bot/:botA` returns `401`, and clicking callbacks for an order whose `assignedOrderBotId !== botId` triggers an alert and refuses mutation (pinned in **Task 2** & **Task 4**).
2. **Missing fulfillment routing or missing `AUTO_API` provider at checkout** -> Purchasing a `MANUAL_GROUP` product without an active group/Order Bot, or an `AUTO_API` product with an unknown provider key, rejects **before** wallet debit with zero balance deduction and zero orphan order (pinned in **Task 3**).
3. **Cross-operator credential deep-link & cross-ticket attachment proxy oracle** -> User B invoking `?start=cred_<orderId>` on an Order Bot for an order claimed by Operator A is denied cleanly without revealing credentials, and requesting a `fileId` from `ticketB` via `GET /api/v1/support/tickets/:ticketA/attachments/:fileId` returns `404` without hitting Telegram (pinned in **Task 4** & **Task 5**).
4. **Order-scoped `[📨 Reply for #<orderCode>]` collision under concurrent orders** -> Tapping `ord:reply:<orderId>` scopes `ctx.session` to that exact `orderId`, delivers the reply to that order's claiming operator via its `assignedOrderBotId`, and rejects/clears gracefully if that order is no longer awaiting info while leaving sibling active orders untouched (pinned in **Task 6**).
5. **SLA 20-minute timer calculation with `awaitingCustomerInfo` pause** -> An order claimed 25 minutes ago that spent 15 minutes paused in `awaitingCustomerInfo` has only 10 effective active minutes (`now - claimedAt - slaPausedDurationMs`) and does NOT fire an SLA warning ping until active operator elapsed time reaches `manualSlaMinutes` (pinned in **Task 4**).

---

## File Structure

| Path | Responsibility |
| :--- | :--- |
| `packages/shared/src/schemas/fulfillment.schema.ts`, `packages/shared/src/index.ts` | Canonical Zod DTO schemas for Order Bots, Fulfillment Groups, Support Tickets, Order Reassign/Complete, and `TicketAttachmentMediaType` |
| `.env.example` | Document `API_PUBLIC_URL`, `ADMIN_PUBLIC_URL`, `ORDER_BOTS_PUBSUB_CHANNEL`, `AUTO_API_TIMEOUT_MS`, `AUTO_API_POLL_DELAY_MS`, `AUTO_API_MAX_POLLS` |
| `apps/api/src/modules/staff/staff.service.ts` | Add `findActiveByTelegramUserId` and `findActiveByIds` for Telegram group/order-bot whitelisting and support assignment |
| `apps/api/src/modules/bots/order-bots/schemas/{order-bot,fulfillment-group}.schema.ts` | `order_bots` and `fulfillment_groups` Mongoose schemas & exact spec unique/lookup indexes |
| `apps/api/src/modules/bots/order-bots/{order-bot.types,order-bot-registry.service,fulfillment-groups.service,order-bots.controller,fulfillment-groups.controller,order-bots.webhook.controller,order-bot.handlers,order-bots.module}.ts` | Dynamic `grammY` registry (`getMe()`, AES-256-GCM token/secret storage, Redis Pub/Sub `order-bots:events`, per-bot `NotificationsWorker` sync), group CRUD/routing/SLA stats, `/webhooks/telegram/order-bot/:botId`, and `MANUAL_GROUP` callback handlers |
| `apps/api/src/modules/health/{health.controller,health.module}.ts` | Extend `/api/v1/health` with optional non-breaking `orderBots` counts (`total`, `active`, `webhookError`) |
| `apps/api/src/modules/fulfillment/adapters/{topup-adapter.interface,pubg-mock.adapter,freefire-bd-mock.adapter}.ts` | Pluggable `ITopupProviderAdapter`, `TopupProviderRegistryService`, and deterministic `pubg_mock` / `freefire_bd_mock` adapters (nickname check, submit, status poll) |
| `apps/api/src/modules/fulfillment/{fulfillment.types,fulfillment-queue.service,fulfillment.service,manual-fulfillment.service,fulfillment.worker,fulfillment.module}.ts` | `AUTO_API` dispatcher & ambiguous timeout poller, `MANUAL_GROUP` card posting + exclusive lock + `403` DM handshake + cross-bot OTP relay + SLA timers + `[Fail & Refund]` cap, 24h credential purge cron, and `FulfillmentWorker` |
| `apps/api/src/modules/orders/{orders.service,orders.controller,orders.module}.ts` | Unified `createOrder` (`AUTO_STOCK`/`AUTO_API`/`MANUAL_GROUP`), expanded `REFUNDABLE_STATUSES`, `completeOrderAtomically`, `manualCompleteOrder`, `forceReassignOrder`, and `/orders/:id/{reassign,complete}` RBAC endpoints |
| `apps/api/src/modules/notifications/customer-copy.ts` | Phase 4 Customer DM HTML templates (`orderProcessing`, `orderOtpRequested`, `orderOtpReminder`, `orderOtpTimedOut`, `orderApiFailedRefunded`, `supportTicketCreated`, `supportStaffReplied`, `supportStatusUpdated`) |
| `apps/api/src/modules/support/schemas/support-ticket.schema.ts`, `support.{types,service,controller,module}.ts` | `support_tickets` schema & indexes, `maxOpenTicketsPerUser` cap, multi-turn customer/staff threads, one-way Staff Support Group Rich Alerts, and authenticated `GET /api/v1/support/tickets/:id/attachments/:fileId` stream proxy |
| `apps/api/src/modules/bots/customer-bot/{customer-bot.context,customer-bot.handlers,customer-bot.service,customer-bot.module}.ts` | `AUTO_API` & `MANUAL_GROUP` checkout (`qty=1` + nickname check warning), `[📨 Reply for #<orderCode>]` order-scoped relay FSM, and `🛟 Customer Support` + `/support` multi-turn photo/document ticket FSM |
| `apps/api/src/app.module.ts`, `apps/api/src/worker.module.ts` | Mount `OrderBotsModule`, `FulfillmentModule`, `SupportModule` in `AppModule`; mount `OrderBotsModule`, `CatalogModule`, `StockModule`, `OrdersModule`, `FulfillmentModule` & `FulfillmentWorker` in `WorkerModule` |
| `apps/admin/src/lib/nav-items.ts`, `apps/admin/src/app/(dashboard)/{overview,audit-logs,catalog,orders,fulfillment-groups,support}/page.tsx`, `apps/admin/src/components/{catalog,orders,fulfillment-groups,support}/*` | Dark Midnight Obsidian Admin `/fulfillment-groups` (Order Bots + Group Routing + SLA), `/support` (thread + inline media proxy), `/orders` (Reassign + Manual Complete + SLA/`externalApiRef`), `/catalog` group routing selectors, nav/overview/audit updates |

---

### Task 1: `@dsdukan/shared` Phase 4 Schemas, `.env.example`, and `StaffService` Telegram Lookup

**Files:**
- Create: `packages/shared/src/schemas/fulfillment.schema.ts`
- Modify: `packages/shared/src/index.ts`
- Modify: `.env.example`
- Modify: `apps/api/src/modules/staff/staff.service.ts:68-90`
- Test: `packages/shared/test/phase4-fulfillment-schemas.spec.ts`, `apps/api/test/audit-staff.spec.ts`

**Interfaces:**
- Consumes (`@dsdukan/shared`): `OrderBotStatus`, `TicketTopic`, `TicketStatus` (`enums.ts`); `objectIdRegex` pattern (`24-hex`)
- Produces (`@dsdukan/shared`):
  - `telegramChatIdSchema` (validates integer string `/^-?\d{5,20}$/`)
  - `createOrderBotSchema` / `CreateOrderBotDto`, `updateOrderBotSchema` / `UpdateOrderBotDto`, `rotateOrderBotTokenSchema` / `RotateOrderBotTokenDto`
  - `createFulfillmentGroupSchema` / `CreateFulfillmentGroupDto`, `updateFulfillmentGroupSchema` / `UpdateFulfillmentGroupDto`
  - `forceReassignOrderSchema` / `ForceReassignOrderDto`, `manualCompleteOrderSchema` / `ManualCompleteOrderDto`
  - `TicketAttachmentMediaType` (`'PHOTO' | 'DOCUMENT'`), `ticketAttachmentSchema`, `createSupportTicketSchema`, `replySupportTicketSchema`, `updateSupportTicketSchema` (+ inferred DTO types)
- Produces (`@dsdukan/api`):
  - `StaffService.findActiveByTelegramUserId(telegramUserId: string): Promise<PublicStaff | null>`
  - `StaffService.findActiveByIds(ids: string[]): Promise<PublicStaff[]>`

- [ ] **Step 1: Write failing shared schema tests and `StaffService` lookup test**

```ts
// packages/shared/test/phase4-fulfillment-schemas.spec.ts
import { describe, expect, it } from 'vitest';
import {
  OrderBotStatus,
  TicketStatus,
  TicketTopic,
  createFulfillmentGroupSchema,
  createOrderBotSchema,
  createSupportTicketSchema,
  forceReassignOrderSchema,
  manualCompleteOrderSchema,
  replySupportTicketSchema,
  rotateOrderBotTokenSchema,
  updateOrderBotSchema,
  updateSupportTicketSchema,
} from '../src';

describe('Phase 4 fulfillment & support Zod schemas', () => {
  it('validates OrderBot create, rotate token, and FulfillmentGroup routing payloads', () => {
    const bot = createOrderBotSchema.parse({
      name: '  PUBG Order Bot  ',
      token: '123456:ABC-DEF_token',
    });
    expect(bot.name).toBe('PUBG Order Bot');
    expect(() => rotateOrderBotTokenSchema.parse({ token: 'bad' })).toThrow();
    expect(updateOrderBotSchema.parse({ status: OrderBotStatus.INACTIVE }).status).toBe(
      OrderBotStatus.INACTIVE,
    );

    const group = createFulfillmentGroupSchema.parse({
      name: 'PUBG Desk',
      orderBotId: '507f1f77bcf86cd799439011',
      telegramChatId: '-1001987654321',
      messageThreadId: 42,
      assignedCategoryIds: ['507f1f77bcf86cd799439012'],
    });
    expect(group.messageThreadId).toBe(42);
    expect(() =>
      createFulfillmentGroupSchema.parse({
        name: 'Bad',
        orderBotId: 'not-an-oid',
        telegramChatId: 'abc',
      }),
    ).toThrow();
  });

  it('validates order reassign, manual complete, and support ticket DTOs', () => {
    expect(
      forceReassignOrderSchema.parse({
        targetStaffId: '507f1f77bcf86cd799439011',
        reason: 'Operator went offline',
      }).targetStaffId,
    ).toBe('507f1f77bcf86cd799439011');
    expect(() => manualCompleteOrderSchema.parse({ note: 'ok' })).toThrow();

    const ticket = createSupportTicketSchema.parse({
      topic: TicketTopic.ORDER,
      message: 'Need help with my top-up',
      attachments: [
        {
          telegramFileId: 'AgACAgIAAxkBAAIB',
          mimeType: 'image/png',
          fileName: 'proof.png',
          mediaType: 'PHOTO',
        },
      ],
    });
    expect(ticket.attachments).toHaveLength(1);
    expect(() => replySupportTicketSchema.parse({ text: '' })).toThrow();
    expect(
      updateSupportTicketSchema.parse({ status: TicketStatus.RESOLVED }).status,
    ).toBe(TicketStatus.RESOLVED);
  });
});
```

Also append an integration test in `apps/api/test/audit-staff.spec.ts` verifying `staffService.findActiveByTelegramUserId('777001')` returns active whitelisted staff, returns `null` after `isActive: false`, and `findActiveByIds([...])` excludes inactive staff.

- [ ] **Step 2: Run tests to verify they fail**

Run:
- `pnpm --filter @dsdukan/shared test test/phase4-fulfillment-schemas.spec.ts`
- `pnpm --filter @dsdukan/api test test/audit-staff.spec.ts`
Expected: FAIL (missing schema exports and `findActiveByTelegramUserId` not defined).

- [ ] **Step 3: Implement `fulfillment.schema.ts`, export from `@dsdukan/shared`, update `.env.example`, and add `StaffService` lookup methods**

- Create `packages/shared/src/schemas/fulfillment.schema.ts` with:
  - `objectIdRegex = /^[a-fA-F0-9]{24}$/`
  - `telegramBotTokenSchema`: trimmed string `/^\d{6,15}:[A-Za-z0-9_-]{20,}$/`
  - `telegramChatIdSchema`: trimmed string `/^-?\d{5,20}$/`
  - `createOrderBotSchema`: `{ name (1..80), token }`
  - `updateOrderBotSchema`: `{ name?.min(1).max(80), status?: z.nativeEnum(OrderBotStatus), isWebhookEnabled?: z.boolean().optional() }` (note: store-level status uses `ACTIVE` | `INACTIVE` | `WEBHOOK_ERROR`; manual updates disallow forged arbitrary states outside `ACTIVE`/`INACTIVE` via `.refine` or allow `OrderBotStatus` enum while registry manages `WEBHOOK_ERROR`)
  - `rotateOrderBotTokenSchema`: `{ token: telegramBotTokenSchema }`
  - `createFulfillmentGroupSchema`: `{ name (1..100), orderBotId (oid), telegramChatId, messageThreadId?: z.number().int().min(1).nullable().optional(), assignedCategoryIds?: z.array(oid).default([]), isActive?: z.boolean().default(true) }`
  - `updateFulfillmentGroupSchema`: partial of `createFulfillmentGroupSchema`
  - `forceReassignOrderSchema`: `{ targetStaffId: oid, reason: trimmed string 3..500 }`
  - `manualCompleteOrderSchema`: `{ deliveredNote?: trimmed string max 1000, note: trimmed string 3..500 }`
  - `ticketAttachmentSchema`: `{ telegramFileId: trimmed min 5 max 256, mimeType: trimmed min 3 max 120, fileName: trimmed min 1 max 200, mediaType: z.enum(['PHOTO', 'DOCUMENT']) }`
  - `createSupportTicketSchema`: `{ topic: z.nativeEnum(TicketTopic), relatedOrderId?: oid.nullable().optional(), relatedDepositId?: oid.nullable().optional(), message: trimmed string 1..2000, attachments?: z.array(ticketAttachmentSchema).max(5).default([]) }`
  - `replySupportTicketSchema`: `{ text: trimmed string max 2000, attachments?: z.array(ticketAttachmentSchema).max(5).default([]) }` refined so `text.length > 0 || attachments.length > 0`
  - `updateSupportTicketSchema`: `{ status?: z.nativeEnum(TicketStatus), assignedStaffId?: oid.nullable().optional() }` refined so at least one field is present.
- Export `* from './schemas/fulfillment.schema'` in `packages/shared/src/index.ts`.
- Append Phase 4 env vars to `.env.example` (never touch `.env`):
  `API_PUBLIC_URL=http://localhost:4000`, `ADMIN_PUBLIC_URL=http://localhost:3000`, `ORDER_BOTS_PUBSUB_CHANNEL=order-bots:events`, `AUTO_API_TIMEOUT_MS=5000`, `AUTO_API_POLL_DELAY_MS=10000`, `AUTO_API_MAX_POLLS=6`.
- Add `findActiveByTelegramUserId(telegramUserId: string): Promise<PublicStaff | null>` and `findActiveByIds(ids: string[]): Promise<PublicStaff[]>` to `apps/api/src/modules/staff/staff.service.ts`.

- [ ] **Step 4: Run tests to verify they pass**

Run:
- `pnpm --filter @dsdukan/shared build && pnpm --filter @dsdukan/shared test`
- `pnpm --filter @dsdukan/api test test/audit-staff.spec.ts` (retry ONLY API test with `BypassSandbox: true` if `MongoMemoryReplSet` hits `EPERM 127.0.0.1`)
Expected: PASS (`5+` shared files green, `audit-staff.spec.ts` green).

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/schemas/fulfillment.schema.ts packages/shared/src/index.ts packages/shared/test/phase4-fulfillment-schemas.spec.ts .env.example apps/api/src/modules/staff/staff.service.ts apps/api/test/audit-staff.spec.ts
git commit -m "feat(shared): add phase 4 schemas, env example, and staff telegram lookup"
```

---

### Task 2: `order_bots` & `fulfillment_groups` Domain, `OrderBotRegistryService` (Redis Pub/Sub + Dynamic Webhooks) & `HealthController`

**Files:**
- Create: `apps/api/src/modules/bots/order-bots/schemas/order-bot.schema.ts`
- Create: `apps/api/src/modules/bots/order-bots/schemas/fulfillment-group.schema.ts`
- Create: `apps/api/src/modules/bots/order-bots/order-bot.types.ts`
- Create: `apps/api/src/modules/bots/order-bots/order-bot-registry.service.ts`
- Create: `apps/api/src/modules/bots/order-bots/fulfillment-groups.service.ts`
- Create: `apps/api/src/modules/bots/order-bots/order-bots.controller.ts`
- Create: `apps/api/src/modules/bots/order-bots/fulfillment-groups.controller.ts`
- Create: `apps/api/src/modules/bots/order-bots/order-bots.webhook.controller.ts`
- Create: `apps/api/src/modules/bots/order-bots/order-bots.module.ts`
- Modify: `apps/api/src/modules/health/health.controller.ts`, `apps/api/src/modules/health/health.module.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `apps/api/test/order-bots-registry.e2e.spec.ts`

**Interfaces:**
- Consumes: `AesGcmService`, `REDIS_CLIENT`, `NotificationsWorker` (`@Optional()` in API process, injected in `WorkerModule` or bound via setter/event), `AuditService`, `Category` (`categories.schema`), `Product` (`product.schema`), `Order` (`order.schema`)
- Produces:
  - `ORDER_BOT_TELEGRAM_CLIENT` DI token & `IOrderBotTelegramClient` (`getMe(token)`, `setWebhook(token, url, secretToken)`, `deleteWebhook(token)`, `sendTestMessage(token, chatId, html, threadId?)`)
  - `OrderBotRegistryService`: `listBots()`, `getBotById()`, `createBot(dto, actor)`, `updateBot(id, dto, actor)`, `rotateToken(id, dto, actor)`, `testBotHealth(id)`, `getRuntimeBot(botId)`, `verifyWebhookSecret(botId, providedHeader)`, `processUpdate(botId, update)`, `reloadFromDatabase()`, `getHealthCounts()`
  - `FulfillmentGroupsService`: `listGroups()`, `getGroupById()`, `createGroup(dto, actor)`, `updateGroup(id, dto, actor)`, `testGroupPost(id, actor)`, `resolveGroupAndBotForProduct(product, category)`
  - Webhook route: `POST /webhooks/telegram/order-bot/:botId` (excluded from `/api/v1` global prefix cleanly via `webhooks/*path` in `app.setup.ts`)
  - Admin RBAC APIs:
    - `GET/POST/PATCH /api/v1/order-bots`, `POST /api/v1/order-bots/:id/rotate-token`, `POST /api/v1/order-bots/:id/test` (`Permission.ORDER_BOTS_MANAGE`)
    - `GET/POST/PATCH /api/v1/fulfillment-groups`, `POST /api/v1/fulfillment-groups/:id/test-post`, `GET /api/v1/fulfillment-groups/:id/sla` (`Permission.FULFILLMENT_GROUPS_MANAGE`)

- [ ] **Step 1: Write failing e2e test `apps/api/test/order-bots-registry.e2e.spec.ts`**

Test assertions to pin:
1. **AES-256-GCM encryption & write-only response:** `POST /api/v1/order-bots` creates two bots (`PUBG Order Bot`, `Yalla Login Bot`) via mocked `ORDER_BOT_TELEGRAM_CLIENT.getMe()`; MongoDB stores encrypted `tokenEncrypted` / `webhookSecretEncrypted` (`v1:...`), while REST responses NEVER contain `token`, `tokenEncrypted`, or `webhookSecretEncrypted` (`admin_audit_logs` snapshots also strip secrets!).
2. **Webhook isolation & constant-time secret check (Review Focus #1):** `POST /webhooks/telegram/order-bot/:botA` with Bot B's secret returns `401 Unauthorized`; invalid update payload returns `400`; inactive bot returns `404`/`401`; valid secret returns `200 { ok: true }` and dispatches to Bot A's runtime handler.
3. **Redis Pub/Sub cross-process sync & `NotificationsWorker` token resolver:** Creating or rotating a bot publishes `{ type: 'BOT_UPDATED', botId }` on `ORDER_BOTS_PUBSUB_CHANNEL` (`order-bots:events`); a second `OrderBotRegistryService` instance + attached `NotificationsWorker` picks up the newly rotated token without restart and initializes `tg-notify-<botId>` resolver.
4. **Fulfillment group binding & routing precedence:** `POST /api/v1/fulfillment-groups` enforces unique `{ telegramChatId, messageThreadId }` (`messageThreadId ?? null` or distinct partial/null handling without false collisions across null threads on different chats!), binds groups to Bot A / Bot B, tests `test-post`, resolves routing precedence (`product.fulfillmentGroupId` -> `category.defaultFulfillmentGroupId` -> `assignedCategoryIds` match -> single active fallback), and verifies `FINANCE`/`OPERATOR`/`SUPPORT` receive `403` on `/order-bots` & `/fulfillment-groups` while `MANAGER`/`SUPER_ADMIN` succeed.
5. **Health summary:** `GET /api/v1/health` returns `{ status: 'ok', mongoReplicaSet, redis: 'ok', orderBots: { total: 2, active: ..., webhookError: ... } }`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test test/order-bots-registry.e2e.spec.ts`
Expected: FAIL (missing `order-bots` module).

- [ ] **Step 3: Implement `order_bots`, `fulfillment_groups`, `OrderBotRegistryService`, `FulfillmentGroupsService`, controllers, and `HealthController` update**

- `order-bot.schema.ts`: exact spec fields (`name`, `botTelegramId`, `botUsername`, `tokenEncrypted`, `webhookSecretEncrypted`, `status: OrderBotStatus`, `isWebhookEnabled`, `lastError?: string | null`, `lastHealthCheckAt?: Date | null`), indexes `{ botTelegramId: 1 }` unique, `{ botUsername: 1 }` unique, `{ status: 1 }`.
- `fulfillment-group.schema.ts`: exact spec fields (`name`, `orderBotId`, `telegramChatId`, `messageThreadId: number | null`, `assignedCategoryIds: Types.ObjectId[]`, `isActive`), indexes `{ telegramChatId: 1, messageThreadId: 1 }` unique, `{ orderBotId: 1 }`, `{ assignedCategoryIds: 1 }`.
- `order-bot-registry.service.ts`:
  - Uses `AesGcmService` (`decrypt` / `encrypt`) and constant-time `timingSafeEqual(sha256(provided), sha256(decryptedSecret))`.
  - In `NODE_ENV !== 'test'`, subscribes a duplicated `ioredis` subscriber connection (`redis.duplicate()`) on `ORDER_BOTS_PUBSUB_CHANNEL` (`order-bots:events`) and cleans it up in `onModuleDestroy()`. In `NODE_ENV === 'test'`, supports an in-process emitter / explicit subscriber hook or `ioredis-mock` cleanly without unhandled open handles.
  - Dynamically constructs `Bot` (`grammY`) instances keyed by `botId`, calls `registerUpdateHandler(handler)` hook so Task 4 plugs in `MANUAL_GROUP` callback/command handlers cleanly without circular imports, and syncs `notificationsWorker?.registerBotTokenResolver(botId, ...)` + `ensureWorkerForBot(botId)` when running inside `WorkerModule`.
  - On `BOT_MODE=webhook`, calls `setWebhook(${API_PUBLIC_URL}/webhooks/telegram/order-bot/${botId}, secret)`; on failure sets `status = WEBHOOK_ERROR` and `lastError` without crashing API startup. On `BOT_MODE=polling`, runs non-blocking polling loop cleanly and stops in `onModuleDestroy()`.
  - `testBotHealth(id)` calls `getMe()`, refreshes `botUsername`/`lastHealthCheckAt`, and updates `ACTIVE`/`WEBHOOK_ERROR`.
- `fulfillment-groups.service.ts`: validates `orderBotId` exists (`ACTIVE` when activating group), checks assigned category IDs exist, writes `admin_audit_logs` (`module: 'fulfillment_groups'`), and computes SLA metrics from `orders` (`assignedGroupId`). `testGroupPost(id)` decrypts the bound Order Bot's token, sends a test message (`sendTestMessage` supporting `message_thread_id`), and audits `FULFILLMENT_GROUP_TEST_POST`.
- `health.controller.ts` & `health.module.ts`: inject `@Optional() OrderBotRegistryService` so `HealthController` remains backwards-compatible with Phase 1 tests while including `orderBots` summary when mounted.
- Register `OrderBotsModule` in `AppModule`.

- [ ] **Step 4: Run tests to verify it pass**

Run:
- `pnpm --filter @dsdukan/api test test/order-bots-registry.e2e.spec.ts`
- `pnpm --filter @dsdukan/api test test/health-rs.e2e-spec.ts`
(Retry ONLY API test commands with `BypassSandbox: true` if `MongoMemoryReplSet` hits `EPERM 127.0.0.1`.)
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/bots/order-bots apps/api/src/modules/health apps/api/src/app.module.ts apps/api/test/order-bots-registry.e2e.spec.ts
git commit -m "feat(api): add order_bots registry, redis pubsub sync, dynamic webhooks, and fulfillment groups"
```

---

### Task 3: `AUTO_API` Mock Adapters (`pubg_mock`, `freefire_bd_mock`), Unified Checkout, `FulfillmentWorker` & 24h Credential Purge

**Files:**
- Create: `apps/api/src/modules/fulfillment/fulfillment.types.ts`
- Create: `apps/api/src/modules/fulfillment/adapters/topup-adapter.interface.ts`
- Create: `apps/api/src/modules/fulfillment/adapters/pubg-mock.adapter.ts`
- Create: `apps/api/src/modules/fulfillment/adapters/freefire-bd-mock.adapter.ts`
- Create: `apps/api/src/modules/fulfillment/fulfillment-queue.service.ts`
- Create: `apps/api/src/modules/fulfillment/fulfillment.service.ts`
- Create: `apps/api/src/modules/fulfillment/fulfillment.worker.ts`
- Create: `apps/api/src/modules/fulfillment/fulfillment.module.ts`
- Modify: `apps/api/src/modules/notifications/customer-copy.ts`
- Modify: `apps/api/src/modules/orders/orders.service.ts`
- Modify: `apps/api/src/modules/orders/orders.controller.ts`
- Modify: `apps/api/src/modules/orders/orders.module.ts`
- Modify: `apps/api/src/app.module.ts`, `apps/api/src/worker.module.ts`
- Test: `apps/api/test/fulfillment-auto-api.e2e.spec.ts`

**Interfaces:**
- Consumes: `Order`, `Product`, `Category`, `Package`, `WalletService`, `ReferralsService`, `StockService`, `NotificationsService`, `AuditService`, `SettingsService`, `OrderBotsModule` (`FulfillmentGroupsService` via `@Optional()` or module import), `StaffService`
- Produces:
  - `TOPUP_PROVIDER_ADAPTERS` DI token & `TopupProviderRegistryService` (`checkNickname(providerKey, params)`, `submitTopup(providerKey, params)`, `pollStatus(providerKey, params)`)
  - `FULFILLMENT_QUEUE_TRANSPORT` DI token (`InMemoryFulfillmentQueueTransport` in `test`, `BullMqFulfillmentQueueTransport` in dev/prod)
  - `FulfillmentQueueService`: `enqueueApiDispatch(orderId)`, `enqueueApiStatusPoll(orderId, attempt, delayMs)`, `enqueueManualSlaWarning(orderId, delayMs)`, `enqueueOtpReminder(orderId, requestedAtMs, delayMs)`, `enqueueOtpTimeout(orderId, requestedAtMs, delayMs)`
  - `FulfillmentService`: `checkProductNickname(product, customerInputs)`, `processApiOrder(orderId, opts?)`, `pollApiOrder(orderId, attempt)`, `purgeExpiredCustomerInputs(now?: Date)`
  - `OrdersService`:
    - `createOrder({ userId, dto, notifyCustomerReceipt? })` (supports `AUTO_STOCK`, `AUTO_API`, and `MANUAL_GROUP` cleanly while preserving `createAutoStockOrder` as alias/wrapper so Phase 2 callers & tests remain 100% intact)
    - `completeOrderAtomically({ orderId, actor, deliveryData?, externalApiRef?, note })` (marks `COMPLETED`, credits 1% referral atomically inside `withTransaction`, notifies referrer)
    - `manualCompleteOrder(orderId, dto, actor)` (`POST /api/v1/orders/:id/complete`, `Permission.ORDERS_FULFILL_MANUAL`, `SUPER_ADMIN | MANAGER | OPERATOR` for `claimedByStaffId` or Manager/Admin override)
    - `forceReassignOrder(orderId, dto, actor)` (`POST /api/v1/orders/:id/reassign`, `Permission.ORDERS_FORCE_REASSIGN`, `SUPER_ADMIN | MANAGER`)
  - `FulfillmentWorker`: standalone BullMQ consumer for `fulfillment-api`, `fulfillment-sla`, and daily repeatable `credential-purge`, wired into `WorkerModule`.

- [ ] **Step 1: Write failing e2e test `apps/api/test/fulfillment-auto-api.e2e.spec.ts`**

Test assertions to pin:
1. **Checkout pre-validation (Review Focus #2):** Attempting to buy an `AUTO_API` product with an unregistered `providerKey` OR a `MANUAL_GROUP` product with no active Fulfillment Group / active Order Bot fails **before** `walletService.debitForPurchase` — user balance stays unchanged and zero `orders` document is written. Also rejects `quantity !== 1` for `AUTO_API` / `MANUAL_GROUP`.
2. **Mock/Sandbox `pubg_mock` & `freefire_bd_mock` nickname check & outcomes:**
   - Deterministic triggers in mock adapters (and injectable adapter test hooks):
     - Explicit `player_id` `"0000000"` (`NOT_FOUND`) returns `{ status: 'NOT_FOUND', message: 'Player Not Found' }`.
     - Explicit `player_id` `"9999999"` (`UNAVAILABLE` / timeout) returns `{ status: 'UNAVAILABLE', reason: '...' }`.
     - Standard ID (`"5123456789"`) resolves nickname (e.g. `"DS_PUBG_5123456789"` / `"DS_FF_1928374650"`).
   - `submitTopup` outcomes:
     - Standard success -> `OrdersService.completeOrderAtomically` transitions `PROCESSING_API -> COMPLETED`, sets `externalApiRef`, pays 1% referral commission atomically, and notifies customer via Main Customer Bot.
     - Explicit rejection with `autoRefundOnApiReject = true` -> immediately ACID refunds `REFUNDED`, does NOT pay referral commission, notifies customer; with `autoRefundOnApiReject = false` -> transitions to `FAILED_PENDING_REFUND` without auto-refund.
     - Ambiguous `504` timeout -> holds in `PROCESSING_API` (NO auto-refund!), enqueues status poll using `orderCode` idempotency; if upstream poll returns `SUCCESS`, completes & credits 1% referral without double-charge; if still ambiguous past `AUTO_API_MAX_POLLS`, transitions/escalates to Admin `/orders` (`FAILED_PENDING_REFUND` or flagged exception note + Ops alert without refunding, preserving `externalApiRef`) for Finance resolution.
3. **Expanded Admin refund & manual resolve:** Finance refunds a stuck `PROCESSING_API` / `QUEUED_MANUAL` order (`FULL` mode) cleanly without `AUTO_STOCK` stock-count errors; `MANAGER` force-reassigns and manual-completes (`POST /api/v1/orders/:id/complete`).
4. **24-hour credential auto-purge cron:** Orders reaching `COMPLETED`, `REFUNDED`, or `REJECTED_NO_REFUND` > 24h ago have `customerInputsEncrypted` wiped to `null` and `customerInputsPurgedAt` set while `deliveryDataEncrypted` (and `customerInputsPlain`) stays preserved! Orders < 24h old or non-terminal are NOT purged.
5. **`WorkerModule` DI compilation:** Compiling `WorkerModule` with `FulfillmentWorker` alongside `NotificationsWorker` and `PaymentsWorker` succeeds cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test test/fulfillment-auto-api.e2e.spec.ts`
Expected: FAIL (missing `FulfillmentModule` and unified checkout).

- [ ] **Step 3: Implement `AUTO_API` adapters, `FulfillmentQueueService`, `FulfillmentService`, `FulfillmentWorker`, `OrdersService` upgrades, and `WorkerModule` wiring**

- Implement deterministic `PubgMockAdapter` (`providerKey = 'pubg_mock'`) and `FreefireBdMockAdapter` (`providerKey = 'freefire_bd_mock'`), honoring `orderCode` idempotency in memory so repeat polls return consistent status. Include controllable test-hook or deterministic ID conventions (`0000000` -> `NOT_FOUND`, `9999999` -> nickname timeout, `...FAIL` / test IDs `88888801` -> explicit reject, `88888802` -> transient timeout then polled success, `88888803` -> persistent timeout escalation) plus mock override API for tests!
- Update `OrdersService`:
  - Expand `REFUNDABLE_STATUSES` to include `PROCESSING_API`, `QUEUED_MANUAL`, `IN_PROGRESS_MANUAL`, `FAILED_PENDING_REFUND`, `COMPLETED`, `PARTIALLY_REFUNDED`. Note: `FULL` refund on `AUTO_STOCK` keeps checking `stockRes.refundedQuantity !== remainingQty` (except `FAILED_PENDING_REFUND`), whereas `AUTO_API`/`MANUAL_GROUP` refund skips stock item lookup cleanly. Keep partial-refund restriction to `AUTO_STOCK`.
  - Pre-validate routing (`FulfillmentGroupsService.resolveGroupAndBotForProduct`) for `MANUAL_GROUP` and provider registry (`TopupProviderRegistryService.hasProvider`) for `AUTO_API` **before** opening the wallet debit transaction.
  - Inject `@Optional()` `FulfillmentQueueService` and `@Optional()` `ManualFulfillmentService` (`forwardRef` or clean event/service split to avoid circularity!) so `OrdersService` dispatches `AUTO_API` (`fulfillmentQueue.enqueueApiDispatch`) or posts `MANUAL_GROUP` cards post-commit. Keeping `ManualFulfillmentService` depending on `OrdersService` (`completeOrderAtomically` / `refundOrder`) while `OrdersService` calls an injected `@Optional() ManualFulfillmentService` or dispatches via `FulfillmentService` avoids circular runtime errors if structured cleanly (best pattern: `OrdersService` owns ACID order creation, completion, refund, reassign, reject; `FulfillmentService` & `ManualFulfillmentService` depend on `OrdersService` + `OrderBotRegistryService` + `FulfillmentQueueService`; for checkout dispatch, `FulfillmentQueueService` enqueues `manual-dispatch` or `@Optional() MANUAL_DISPATCH_HANDLER` hook registered on module init — zero circular DI!).
- Wire `OrderBotsModule`, `CatalogModule`, `StockModule`, `OrdersModule`, `FulfillmentModule`, and `FulfillmentWorker` into `WorkerModule` (preserving `ignoreEnvFile: process.env.NODE_ENV === 'test'`), plus `AppModule`.

- [ ] **Step 4: Run tests to verify they pass**

Run:
- `pnpm --filter @dsdukan/api test test/fulfillment-auto-api.e2e.spec.ts`
- `pnpm --filter @dsdukan/api test test/orders.e2e.spec.ts test/orders-concurrency.e2e.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/fulfillment apps/api/src/modules/orders apps/api/src/modules/notifications/customer-copy.ts apps/api/src/app.module.ts apps/api/src/worker.module.ts apps/api/test/fulfillment-auto-api.e2e.spec.ts
git commit -m "feat(api): add AUTO_API mock adapters, unified checkout, FulfillmentWorker, and 24h credential purge"
```

---

### Task 4: `MANUAL_GROUP` Exclusive Claim Lock, `403` DM Handshake, Cross-Bot OTP Relay, SLA Timers & `[Fail & Refund]` Cap

**Files:**
- Create: `apps/api/src/modules/fulfillment/manual-fulfillment.service.ts`
- Create: `apps/api/src/modules/bots/order-bots/order-bot.handlers.ts`
- Modify: `apps/api/src/modules/bots/order-bots/order-bot-registry.service.ts`
- Modify: `apps/api/src/modules/fulfillment/fulfillment.worker.ts`
- Modify: `apps/api/src/modules/fulfillment/fulfillment.module.ts`
- Modify: `apps/api/src/modules/notifications/customer-copy.ts`
- Test: `apps/api/test/manual-group-fulfillment.e2e.spec.ts`

**Interfaces:**
- Consumes: `Order`, `OrderBotRegistryService`, `FulfillmentGroupsService`, `OrdersService`, `StaffService`, `SettingsService`, `UsersService`, `NotificationsService`, `FulfillmentQueueService`, `AuditService`, `AesGcmService`
- Produces:
  - `ManualFulfillmentService`:
    - `dispatchManualOrder(orderId: string): Promise<void>` (posts non-sensitive group card via assigned Order Bot to `telegramChatId` + optional `messageThreadId`; schedules `manualSlaMinutes` warning job)
    - `handleClaimCallback(botId: string, staffTgId: string, actorLabel: string, orderId: string): Promise<ClaimCallbackResult>`
    - `handleCredentialDeepLinkStart(botId: string, userTgId: string, orderId: string): Promise<{ ok: boolean; html?: string; alert?: string }>`
    - `handleRequestInfoPreset(botId: string, staffTgId: string, orderId: string, promptType: CustomerInfoPromptType, customPrompt?: string): Promise<ActionResult>`
    - `submitCustomerInfoReply(userId: string, orderId: string, replyText: string): Promise<{ orderCode: string }>`
    - `handleReleaseCallback(botId: string, staffTgId: string, orderId: string): Promise<ActionResult>`
    - `handleCompleteCallback(botId: string, staffTgId: string, orderId: string): Promise<ActionResult>`
    - `handleFailAndRefundCallback(botId: string, staffTgId: string, orderId: string, reason?: string): Promise<ActionResult>`
    - `handleForceReassignTelegram(botId: string, actorTgId: string, orderId: string, targetStaffId: string): Promise<ActionResult>`
    - `processSlaWarningJob(orderId: string)`, `processOtpReminderJob(orderId, requestedAtMs)`, `processOtpTimeoutJob(orderId, requestedAtMs)`

- [ ] **Step 1: Write failing e2e test `apps/api/test/manual-group-fulfillment.e2e.spec.ts`**

Test assertions to pin:
1. **Multi-bot card dispatch & sensitive masking:** Order on Bot A posts a card to Bot A's group (with `message_thread_id` when configured) containing `orderCode`, product/package, amount, and non-sensitive inputs ONLY — encrypted `isSensitive` login/password NEVER appears in group HTML! Order on Bot B routes strictly to Bot B's group.
2. **Wrong-bot callback & non-staff spoof (Review Focus #1):** Callback sent to Bot B for an order owned by Bot A, OR from a `telegramUserId` not in active `staff_users` (`FINANCE`/`SUPPORT`/unregistered user), is rejected with an alert and mutates nothing.
3. **Atomic parallel `[Claim Order]` & `403` DM handshake (Review Focus #3):** Dispatching 2 concurrent `[Claim Order]` clicks (`Op1` and `Op2`) succeeds for exactly 1 operator (`Promise.all`), edits the group card to `🔒 Claimed by @Op1`, removes `[Claim Order]`, and sends decrypted credentials via Bot A DM strictly to `Op1`. When Bot A's `sendMessage` throws `403 Forbidden: bot can't initiate conversation with a user`, the bot replies with an alert + deep-link `https://t.me/<botAUsername>?start=cred_<orderId>`. When `Op2` clicks `?start=cred_<orderId>`, it refuses with `"Locked by ..."` and zero credentials leaked; when `Op1` clicks it, Bot A delivers the credentials DM!
4. **Lock enforcement & `[Request OTP / Info]` cross-bot relay + SLA pause/resume (Review Focus #5):**
   - `Op2` clicking `[Mark Completed]`, `[Fail & Refund]`, `[Request OTP / Info]`, or `[Release]` receives `"Locked by ..."` popup.
   - `Op1` clicking `[Request OTP / Info]` -> preset `OTP` sets `awaitingCustomerInfo = true`, `customerInfoRequestedAt`, `customerInfoPromptType = OTP`, and enqueues an order-scoped Main Customer Bot message with `[📨 Reply for #<orderCode>]` (`ord:reply:<orderId>`) + 10m reminder + 30m timeout jobs.
   - While `awaitingCustomerInfo === true`, firing `processSlaWarningJob(orderId)` does NOT warn!
   - When the customer submits OTP `"482910"` via `submitCustomerInfoReply`: `awaitingCustomerInfo` clears, `slaPausedDurationMs` increments by `now - customerInfoRequestedAt`, `"482910"` is appended to `customerInputsEncrypted` (NEVER posted in plain to group), group card only adds timestamped non-sensitive notice `"📩 Customer sent requested info at ..."`, Bot A DMs the OTP privately to `Op1`, and SLA warning is rescheduled for remaining active time (`manualSlaMinutes * 60000 - activeElapsed`). If `claimedAt` was 25m ago with `slaPausedDurationMs = 15m` (`activeElapsed = 10m < 20m`), `processSlaWarningJob` skips and reschedules rather than warning prematurely! Once `activeElapsed >= 20m`, it posts the SLA warning to the group and sets `slaWarnedAt`.
5. **10m OTP reminder & 30m OTP timeout:** `processOtpReminderJob` sends `CUSTOMER_COPY.orderOtpReminder` only while still `awaitingCustomerInfo && customerInfoRequestedAt === requestedAtMs`; `processOtpTimeoutJob` alerts claiming operator / updates group card allowing `[Fail & Refund]`.
6. **`[Release]`, `[Fail & Refund]` cap, and `[Mark Completed]`:**
   - `[Release]` clears claim (`QUEUED_MANUAL`) and restores `[Claim Order]` button on group card.
   - `[Fail & Refund]` within `Op1.operatorAutoRefundCap` executes immediate ACID `REFUNDED`; exceeding `operatorAutoRefundCap` marks `FAILED_PENDING_REFUND` (requiring Finance/Manager approval, zero double-refund).
   - `[Mark Completed]` atomically marks `COMPLETED`, credits 1% referral commission, and notifies buyer + referrer on Main Customer Bot.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test test/manual-group-fulfillment.e2e.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `ManualFulfillmentService`, `order-bot.handlers.ts`, wire Order Bot webhook handlers & `FulfillmentWorker` SLA/OTP processors**

- Callback data scheme (`<= 64` bytes):
  - `mord:claim:<orderId>`
  - `mord:otp_menu:<orderId>`
  - `mord:otp_req:<orderId>:<OTP|CREDENTIALS|CUSTOM>`
  - `mord:done:<orderId>`
  - `mord:fail:<orderId>`
  - `mord:release:<orderId>`
  - `mord:reassign_menu:<orderId>` / `mord:reassign_to:<orderId>:<staffId>` (Manager/Super Admin only)
- Order Bot `/start` handler: parses `/^cred_([a-fA-F0-9]{24})$/`, verifies `from.id === claimedByOperatorTelegramId` and `order.assignedOrderBotId === botId`, decrypts sensitive credentials, and DMs them once. Also supports Force Reply (`CUSTOM` prompt text from claiming operator stored briefly in Redis `order-bot:custom-prompt:<botId>:<staffTgId>` -> `orderId`).
- All Order Bot outbound notifications route through `NotificationsService.enqueueBotMessage({ botId: orderBotId, ... })` (per-bot `< 25 msg/sec` BullMQ queue), while synchronous interactive webhook feedback (`answerCallbackQuery` alert/popup and `403` deep-link reply) uses the Order Bot's `grammY` `ctx` immediately.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dsdukan/api test test/manual-group-fulfillment.e2e.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/fulfillment/manual-fulfillment.service.ts apps/api/src/modules/fulfillment/fulfillment.worker.ts apps/api/src/modules/fulfillment/fulfillment.module.ts apps/api/src/modules/bots/order-bots/order-bot.handlers.ts apps/api/src/modules/bots/order-bots/order-bot-registry.service.ts apps/api/src/modules/notifications/customer-copy.ts apps/api/test/manual-group-fulfillment.e2e.spec.ts
git commit -m "feat(api): add MANUAL_GROUP exclusive claim lock, 403 handshake, cross-bot OTP relay, and SLA timers"
```

---

### Task 5: `support` Backend Module (`support_tickets`, Max-3 Cap, Media Stream Proxy & Staff Group Rich Alerts)

**Files:**
- Create: `apps/api/src/modules/support/schemas/support-ticket.schema.ts`
- Create: `apps/api/src/modules/support/support.types.ts`
- Create: `apps/api/src/modules/support/support.service.ts`
- Create: `apps/api/src/modules/support/support.controller.ts`
- Create: `apps/api/src/modules/support/support.module.ts`
- Modify: `apps/api/src/modules/notifications/customer-copy.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `apps/api/test/support.e2e.spec.ts`

**Interfaces:**
- Consumes: `User`, `Order`, `Deposit`, `SettingsService`, `AuditService`, `NotificationsService`, `StaffService`
- Produces:
  - `SUPPORT_MEDIA_FETCHER` DI token (`typeof fetch`, mocked cleanly in tests)
  - `SupportService`:
    - `createCustomerTicket(userId, dto): Promise<SupportTicketView>`
    - `appendCustomerReply(userId, ticketId, dto): Promise<SupportTicketView>`
    - `listUserTickets(userId, page, limit): Promise<SupportTicketsPageResult>`
    - `getUserTicketById(userId, ticketId): Promise<SupportTicketView>`
    - `listAdminTickets(query): Promise<SupportTicketsPageResult>`
    - `getAdminTicketById(ticketId): Promise<SupportTicketView>`
    - `replyAsStaff(ticketId, dto, actor): Promise<SupportTicketView>`
    - `updateTicket(ticketId, dto, actor): Promise<SupportTicketView>`
    - `streamAttachmentForAdmin(ticketId, fileId): Promise<{ bytes: Buffer; contentType: string; fileName: string }>`
  - Admin RBAC endpoints (`Permission.SUPPORT_MANAGE` — `SUPER_ADMIN`, `MANAGER`, `SUPPORT`):
    - `GET /api/v1/support/tickets` (`?status=&topic=&assignedStaffId=&search=&page=&limit=`)
    - `GET /api/v1/support/tickets/:id`
    - `POST /api/v1/support/tickets/:id/reply`
    - `PATCH /api/v1/support/tickets/:id`
    - `GET /api/v1/support/tickets/:id/attachments/:fileId` (binary Fastify response with `Content-Type` + safe `Content-Disposition: inline; filename=...` + `X-Content-Type-Options: nosniff`)

- [ ] **Step 1: Write failing e2e test `apps/api/test/support.e2e.spec.ts`**

Test assertions to pin:
1. **Configurable open-ticket cap (`maxOpenTicketsPerUser = 3`):** Creating 3 `OPEN`/`IN_PROGRESS` tickets succeeds (`TKT-...`); creating a 4th rejects with `ConflictException` (`409`); marking 1 `RESOLVED` or `CLOSED` allows creating another ticket.
2. **Order/Deposit linking ownership check:** Linking `relatedOrderId` or `relatedDepositId` belonging to another user throws `ForbiddenException`/`NotFoundException`.
3. **One-way Rich Alert to Telegram Staff Support Group:** When `settings.staffSupportGroupChatId` is configured, ticket creation and customer follow-up replies enqueue a one-way Rich Alert (`adminPublicUrl/support?ticketId=...` link + topic/code/customer/snippet) via `NotificationsService`. Staff replies do NOT loop back into the group; staff replies enqueue a Main Customer Bot DM (`supportStaffReplied`) to the customer and write `admin_audit_logs` (`module: 'support'`).
4. **Media stream proxy security & cross-ticket ownership check (Review Focus #3):** `GET /api/v1/support/tickets/:ticketA/attachments/:fileIdFromTicketA` (`SUPPORT` staff) calls `getFile` + `/file/bot...` with `AbortSignal.timeout` and streams bytes + sanitized `Content-Disposition`; requesting `:fileIdFromTicketB` under `:ticketA` returns `404` without invoking Telegram; timeout returns `503` without leaking `CUSTOMER_BOT_TOKEN`; unauthenticated or `OPERATOR`/`FINANCE` caller receives `401`/`403`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dsdukan/api test test/support.e2e.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `support_tickets` schema, `SupportService`, `SupportController`, `SupportModule`, and register in `AppModule`**

- `support-ticket.schema.ts`: exact spec fields (`ticketCode`, `userId`, `topic`, `relatedOrderId`, `relatedDepositId`, `status`, `assignedStaffId`, `messages: [{ senderType, senderId, text, attachments: [{ telegramFileId, mimeType, fileName, mediaType }], at }]`), indexes `{ ticketCode: 1 }` unique, `{ userId: 1, status: 1 }`, `{ status: 1, updatedAt: -1 }`.
- `SupportController` streams attachment bytes using `@Res()` / Fastify `reply.header(...).send(bytes)` cleanly (`X-Content-Type-Options: nosniff`), mirroring `CatalogController.getEmojiImage`!
- Enforce `fileName` sanitization (strip quotes/newlines/`..`/`/`) before `Content-Disposition`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dsdukan/api test test/support.e2e.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/support apps/api/src/modules/notifications/customer-copy.ts apps/api/src/app.module.ts apps/api/test/support.e2e.spec.ts
git commit -m "feat(api): add support_tickets module, max-3 cap, staff group alerts, and media stream proxy"
```

---

### Task 6: Main Customer Bot Phase 4 Upgrades (`AUTO_API`/`MANUAL_GROUP` Checkout, Nickname Check, Order-Scoped OTP Reply & `/support`)

**Files:**
- Modify: `apps/api/src/modules/bots/customer-bot/customer-bot.context.ts`
- Modify: `apps/api/src/modules/bots/customer-bot/customer-bot.handlers.ts`
- Modify: `apps/api/src/modules/bots/customer-bot/customer-bot.service.ts`
- Modify: `apps/api/src/modules/bots/customer-bot/customer-bot.module.ts`
- Test: `apps/api/test/customer-bot-phase4.e2e.spec.ts`, `apps/api/test/customer-bot.e2e.spec.ts`

**Interfaces:**
- Consumes: `OrdersService.createOrder`, `FulfillmentService.checkProductNickname` (`@Optional()`), `ManualFulfillmentService.submitCustomerInfoReply` (`@Optional()`), `SupportService` (`@Optional()`), `UsersService`, `WalletService`, `PaymentsService`, `Catalog` services, `SettingsService`
- Produces:
  - Updated `CustomerFlowStep` & session drafts: `pendingOrderReply: { orderId: string; orderCode: string } | null`, `pendingSupport: { ticketId?: string; topic?: TicketTopic; relatedOrderId?: string | null; relatedDepositId?: string | null; attachmentMode?: boolean } | null`
  - Unlocks `AUTO_API` & `MANUAL_GROUP` package selection (`qty = 1`), nickname pre-check on last `inputSchema` / primary player ID step, order-scoped `ord:reply:<orderId>` handler, and `/support` + `support:*` multi-turn photo/document handlers, while preserving all `buildEmojiCallbackButton` custom-emoji behavior!

- [ ] **Step 1: Write failing e2e tests in `apps/api/test/customer-bot-phase4.e2e.spec.ts` and update non-AUTO_STOCK expectation in `apps/api/test/customer-bot.e2e.spec.ts`**

Test assertions to pin:
1. **`AUTO_API` checkout + nickname pre-check (`PUBG Auto Top-up`):**
   - `supportsNicknameCheck = true` + `"0000000"` (`NOT_FOUND`) blocks confirmation and re-prompts Player ID!
   - `supportsNicknameCheck = true` + `"9999999"` (`UNAVAILABLE` timeout/`5xx`) shows `"⚠️ Nickname check unavailable right now — please double-check ID 9999999 before confirming"` on confirmation screen and STILL permits `[✅ Confirm Order]`.
   - Valid ID displays resolved nickname (`Nickname: DS_PUBG_5123456789`) on confirmation screen and submits `OrdersService.createOrder` (`PROCESSING_API`, debiting wallet once).
   - Wallet shortfall `< package.price` blocks checkout before creating any order and shows `[💳 Top Up Wallet]` with shortfall.
2. **`MANUAL_GROUP` checkout (`quantity = 1`):** Collects `isSensitive: true` inputs (masked `••••••` in summary HTML!), debits wallet once, creates `QUEUED_MANUAL` order, and notifies customer `"📦 Order Queued for Fulfillment"`.
3. **Order-scoped `[📨 Reply for #<orderCode>]` collision guard (Review Focus #4):** Customer has 2 concurrent manual orders (`ordA` awaiting OTP, `ordB` also open or in catalog browse). Clicking `ord:reply:<ordA>` sets `pendingOrderReply` to `ordA`, ignores sibling orders, submits OTP to `ordA` only, and cleanly resets session; clicking `ord:reply:<completedOrderId>` informs customer that no reply is needed and does NOT overwrite active sessions.
4. **Multi-turn `🛟 Customer Support` (`/support` & `support:home`):**
   - Shows `[🆕 New Support Ticket]` and `[🎫 My Tickets]` (and `[➕ New Ticket]` button on `nav:home` / menu).
   - Walks through Topic -> Optional attach one of last 5 orders OR last 5 deposits (including `[⏭ Skip Link]`) -> Message / Photo / Document upload (including `message:photo` & `message:document` storing `telegramFileId`!).
   - Enforces max 3 open tickets per user with friendly notice on 4th attempt; allows replying into an existing `OPEN`/`IN_PROGRESS` ticket thread (`support:view:<id>` -> `[💬 Reply]` -> sends text or photo/document).

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @dsdukan/api test test/customer-bot-phase4.e2e.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement Main Customer Bot Phase 4 flows & wire `FulfillmentModule` + `SupportModule` into `CustomerBotModule`**

- Keep `@Optional()` constructor injection on `FulfillmentService`, `ManualFulfillmentService`, and `SupportService` in `CustomerBotService` so existing direct-instantiation unit/e2e specs do not break!
- Preserve `buildEmojiCallbackButton` across all category/product/package keyboards.
- Update `apps/api/test/customer-bot.e2e.spec.ts` if any test previously asserted `"Phase 3/4"` placeholder text for `MANUAL_GROUP`/`AUTO_API` products (`showPackageDetail`), replacing it with the real `MANUAL_GROUP` / `AUTO_API` flow check.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @dsdukan/api test test/customer-bot-phase4.e2e.spec.ts test/customer-bot.e2e.spec.ts test/customer-bot-topup.e2e.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/bots/customer-bot apps/api/test/customer-bot-phase4.e2e.spec.ts apps/api/test/customer-bot.e2e.spec.ts
git commit -m "feat(api): add AUTO_API/MANUAL_GROUP checkout, order-scoped OTP reply, and /support bot FSM"
```

---

### Task 7: Admin `/fulfillment-groups` Console, `/orders` Phase 4 Controls & `/catalog` Group Routing Dropdowns

**Files:**
- Modify: `apps/api/src/modules/orders/orders.controller.ts`
- Create: `apps/admin/src/app/(dashboard)/fulfillment-groups/page.tsx`
- Create: `apps/admin/src/components/fulfillment-groups/order-bot-modal.tsx`
- Create: `apps/admin/src/components/fulfillment-groups/rotate-bot-token-modal.tsx`
- Create: `apps/admin/src/components/fulfillment-groups/fulfillment-group-modal.tsx`
- Create: `apps/admin/src/components/orders/reassign-order-modal.tsx`
- Create: `apps/admin/src/components/orders/manual-complete-modal.tsx`
- Modify: `apps/admin/src/components/orders/order-detail-drawer.tsx`
- Modify: `apps/admin/src/app/(dashboard)/orders/page.tsx`
- Modify: `apps/admin/src/components/catalog/category-modal.tsx`
- Modify: `apps/admin/src/components/catalog/product-modal.tsx`
- Modify: `apps/admin/src/app/(dashboard)/catalog/page.tsx`
- Test: `apps/admin/test/fulfillment-groups-page.spec.tsx`, `apps/admin/test/orders-page.spec.tsx`, `apps/admin/test/catalog-builder.spec.tsx`

**Interfaces:**
- Consumes: `/api/v1/order-bots*`, `/api/v1/fulfillment-groups*`, `/api/v1/orders*`, `/api/v1/staff` (`SUPER_ADMIN`/`MANAGER` for reassign picker when `ORDERS_FORCE_REASSIGN` granted — note `MANAGER` lacks `STAFF_MANAGE`, so add lightweight `/api/v1/orders/operators` or `/api/v1/fulfillment-groups/operators` endpoint returning active whitelisted `id/name/role/telegramUserId` under `ORDERS_FORCE_REASSIGN` / `FULFILLMENT_GROUPS_MANAGE` cleanly! Pin exact endpoint in `OrdersController`!), `/api/v1/catalog/*`
- Produces:
  - `/fulfillment-groups` page (`ORDER_BOTS_MANAGE` / `FULFILLMENT_GROUPS_MANAGE`) with two tabs: **Order Bots Registry** (list bots without tokens, Add Bot, Test Bot, Activate/Deactivate, Rotate Token modal) and **Fulfillment Groups & Routing** (list groups + assigned bot + category tags + SLA summary `avgClaimMs`/`avgCompleteMs`/`openCount`, Add/Edit Group, Test Post button)
  - `/orders` upgrades: `assignedOrderBotId` filter dropdown, drawer display of `assignedOrderBotId`, `assignedGroupId`, `claimedByOperatorTelegramId`, `awaitingCustomerInfo` / `slaPausedDurationMs` / `slaWarnedAt`, `externalApiRef`, plus **Force Reassign** (`ORDERS_FORCE_REASSIGN`) and **Manual Complete** (`ORDERS_FULFILL_MANUAL`) modals with `escapeDisabled` on `OrderDetailDrawer`
  - `/catalog` Category & Product modals: `Default Fulfillment Group` (`defaultFulfillmentGroupId`) and `Fulfillment Group Override` (`fulfillmentGroupId`) `<Select>` fields loaded from `/fulfillment-groups` when accessible.

- [ ] **Step 1: Add `/api/v1/orders/assignable-staff` helper endpoint (if needed for `MANAGER` without `STAFF_MANAGE`) + write failing Admin Vitest specs (`fulfillment-groups-page.spec.tsx`, expanded `orders-page.spec.tsx`, `catalog-builder.spec.tsx`)**

Test assertions to pin:
1. `fulfillment-groups-page.spec.tsx`: RBAC gating (`FINANCE`/`OPERATOR`/`SUPPORT` see `AccessDenied`; `MANAGER`/`SUPER_ADMIN` load Order Bots + Groups tabs), write-only token add & rotate submit (`POST /order-bots`, `POST /order-bots/:id/rotate-token`), `Test Connection`, Group create (`POST /fulfillment-groups`), and `Test Post` (`POST /fulfillment-groups/:id/test-post`), confirming Dark Midnight Obsidian classes (`bg-surface`/`#0B1120`) and zero light-only classes.
2. `orders-page.spec.tsx`: Filters by `assignedOrderBotId`, renders `externalApiRef` & SLA pause telemetry in `OrderDetailDrawer`, preserves drawer on `Escape` when `ReassignOrderModal` or `ManualCompleteModal` is open (`escapeDisabled`), and submits `POST /orders/:id/reassign` & `POST /orders/:id/complete`.
3. `catalog-builder.spec.tsx`: Selects `defaultFulfillmentGroupId` in `CategoryModal` and `fulfillmentGroupId` in `ProductModal`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @dsdukan/admin test test/fulfillment-groups-page.spec.tsx test/orders-page.spec.tsx test/catalog-builder.spec.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement Admin `/fulfillment-groups`, `/orders` Phase 4 controls, `/catalog` group routing dropdowns, and `/orders/assignable-staff` endpoint**

- Add `GET /api/v1/orders/assignable-staff` in `OrdersController` (`@RequirePermissions(Permission.ORDERS_FORCE_REASSIGN)`) returning active staff members (`OPERATOR`, `MANAGER`, `SUPER_ADMIN`) with `{ id, name, role, telegramUserId }` — never secrets — so `MANAGER` (who does not have `STAFF_MANAGE`) can populate the Force Reassign modal!
- Update `apps/admin/src/components/orders/refund-order-modal.tsx` or `order-detail-drawer.tsx` (`REFUNDABLE_STATUSES`) to match backend `REFUNDABLE_STATUSES` (`PROCESSING_API`, `QUEUED_MANUAL`, `IN_PROGRESS_MANUAL`, `FAILED_PENDING_REFUND`, `COMPLETED`, `PARTIALLY_REFUNDED`), defaulting stuck non-`AUTO_STOCK` orders cleanly to `FULL` refund mode.
- Handle optional `/fulfillment-groups` fetch gracefully in `CatalogPage` (`canAny([Permission.FULFILLMENT_GROUPS_MANAGE])` or catch `403` cleanly so existing `CatalogPage` mocks don't fail!).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @dsdukan/admin typecheck && pnpm --filter @dsdukan/admin lint && pnpm --filter @dsdukan/admin test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/orders/orders.controller.ts apps/admin/src/app/\(dashboard\)/fulfillment-groups apps/admin/src/components/fulfillment-groups apps/admin/src/components/orders apps/admin/src/app/\(dashboard\)/orders/page.tsx apps/admin/src/components/catalog apps/admin/src/app/\(dashboard\)/catalog/page.tsx apps/admin/test/fulfillment-groups-page.spec.tsx apps/admin/test/orders-page.spec.tsx apps/admin/test/catalog-builder.spec.tsx
git commit -m "feat(admin): add /fulfillment-groups console, /orders phase 4 actions, and /catalog routing"
```

---

### Task 8: Admin `/support` Console, Navigation/Overview/Audit Updates, and Verification Gate 4

**Files:**
- Create: `apps/admin/src/app/(dashboard)/support/page.tsx`
- Create: `apps/admin/src/components/support/ticket-detail-drawer.tsx`
- Modify: `apps/admin/src/lib/nav-items.ts`
- Modify: `apps/admin/src/app/(dashboard)/overview/page.tsx`
- Modify: `apps/admin/src/app/(dashboard)/audit-logs/page.tsx`
- Modify: `apps/admin/test/rbac-sidebar.spec.tsx`
- Modify: `apps/admin/test/settings-staff-pages.spec.tsx`
- Create: `apps/admin/test/support-page.spec.tsx`
- Create: `apps/api/test/phase4-gate.e2e.spec.ts`

**Interfaces:**
- Consumes: `/api/v1/support/tickets*` (including `/api/v1/support/tickets/:id/attachments/:fileId`), `NAV_ITEMS`, `OverviewPage`, `AuditLogsPage`
- Produces:
  - `/support` page (`Permission.SUPPORT_MANAGE` — `SUPER_ADMIN`, `MANAGER`, `SUPPORT`): filter by `status`, `topic`, `search`, `?ticketId=` deep-link auto-opening drawer, multi-turn message thread with `<img src="/api/v1/support/tickets/:id/attachments/:fileId" />` for `PHOTO` and download link for `DOCUMENT`, staff reply box, assignee picker, and status (`OPEN` / `IN_PROGRESS` / `RESOLVED` / `CLOSED`) controls.
  - `NAV_ITEMS` mounts **Order Bots & Groups** (`/fulfillment-groups`, `anyPermissions: [ORDER_BOTS_MANAGE, FULFILLMENT_GROUPS_MANAGE]`, icon `Bot`/`Workflow`) and **Support** (`/support`, `permission: Permission.SUPPORT_MANAGE`, icon `LifeBuoy`), plus `/overview` quick actions and `/audit-logs` module filter (`order_bots`, `fulfillment_groups`, `support`).
  - Gate 4 E2E (`apps/api/test/phase4-gate.e2e.spec.ts`): Full integrated multi-bot, `AUTO_API`, `AUTO_STOCK`, `MANUAL_GROUP`, 24h purge, and `support` verification gate!

- [ ] **Step 1: Write failing Admin specs (`support-page.spec.tsx`, `rbac-sidebar.spec.tsx`, `settings-staff-pages.spec.tsx`) and Gate 4 E2E (`phase4-gate.e2e.spec.ts`)**

Test assertions to pin:
1. `support-page.spec.tsx`: RBAC (`FINANCE`/`OPERATOR` see `AccessDenied`; `SUPPORT`/`MANAGER`/`SUPER_ADMIN` load tickets), `?ticketId=` deep-link opens `TicketDetailDrawer`, renders `PHOTO` via `/api/v1/support/tickets/:id/attachments/:fileId` and `DOCUMENT` download link, submits `POST /support/tickets/:id/reply` and `PATCH /support/tickets/:id`.
2. `rbac-sidebar.spec.tsx`: Verifies `MANAGER` sees `Order Bots & Groups` + `Support`; `SUPPORT` sees `Support` (not `Order Bots & Groups`); `OPERATOR`/`FINANCE` see neither; `SUPER_ADMIN` sees both — plus `/overview` quick actions!
3. `settings-staff-pages.spec.tsx`: Verifies `/audit-logs` module `<Select>` includes `order_bots`, `fulfillment_groups`, `support`.
4. `phase4-gate.e2e.spec.ts`: End-to-end Gate 4 across all flows:
   - Registers `>= 2` Order Bots (`Bot A`, `Bot B`) + `>= 2` Fulfillment Groups (`Group A`, `Group B`), routes PUBG Manual to `Group A / Bot A` and Yalla Login to `Group B / Bot B`.
   - Executes `AUTO_API` (`PUBG Auto Top-up` with nickname check + success + explicit reject auto-refund + ambiguous `504` poll) & `AUTO_STOCK` purchase on Main Customer Bot.
   - Executes `MANUAL_GROUP` exclusive lock race (`Op1` wins, `Op2` blocked), `403` deep-link `?start=cred_<orderId>` (`Op2` denied, `Op1` succeeds), cross-bot `[Request OTP / Info]` -> customer order-scoped `[📨 Reply for #<orderCode>]` -> SLA pause/resume -> `[Mark Completed]` + 1% referral payout, plus `[Fail & Refund]` cap exceed -> `FAILED_PENDING_REFUND` -> Finance/Admin resolution and `REJECTED_NO_REFUND`.
   - Triggers `purgeExpiredCustomerInputs` 24h+ post-completion -> verifies `customerInputsEncrypted === null` while `deliveryDataEncrypted` remains readable in Customer Bot `My Orders`.
   - Executes multi-turn `/support` ticket with photo attachment, one-way Staff Support Group Rich Alert, authenticated Admin media stream proxy, and Staff reply back to Customer DM.

- [ ] **Step 2: Run tests to verify they fail**

Run:
- `pnpm --filter @dsdukan/admin test test/support-page.spec.tsx test/rbac-sidebar.spec.tsx`
- `pnpm --filter @dsdukan/api test test/phase4-gate.e2e.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `/support`, `nav-items.ts`, `overview/page.tsx`, `audit-logs/page.tsx`, and finish Gate 4 integration**

- Support `?ticketId=` via `useSearchParams()` wrapped cleanly in `<Suspense>` inside `apps/admin/src/app/(dashboard)/support/page.tsx` (so Next.js static generation in `pnpm build` succeeds with zero CSR bailout errors!).

- [ ] **Step 4: Run full Verification Gate 4 across the entire monorepo**

Run individually:
1. `rm -rf apps/admin/.next && pnpm build && ls -la apps/api/dist/worker.js`
2. `pnpm typecheck`
3. `pnpm lint`
4. `pnpm --filter @dsdukan/shared test`
5. `pnpm --filter @dsdukan/admin test`
6. `pnpm --filter @dsdukan/api test` (sandboxed first; if `MongoMemoryReplSet` hits `connect EPERM 127.0.0.1`, retry ONLY `pnpm --filter @dsdukan/api test` with `BypassSandbox: true`)
Expected: Exit `0` across build (including `/fulfillment-groups` and `/support` Next.js routes and `apps/api/dist/worker.js`), typecheck, lint, and all test files with `0` failed and `0` skipped tests!

- [ ] **Step 5: Commit**

```bash
git add apps/admin/src/app/\(dashboard\)/support apps/admin/src/components/support apps/admin/src/lib/nav-items.ts apps/admin/src/app/\(dashboard\)/overview/page.tsx apps/admin/src/app/\(dashboard\)/audit-logs/page.tsx apps/admin/test/support-page.spec.tsx apps/admin/test/rbac-sidebar.spec.tsx apps/admin/test/settings-staff-pages.spec.tsx apps/api/test/phase4-gate.e2e.spec.ts
git commit -m "feat(admin): add /support console, navigation wiring, and pass phase 4 verification gate"
```
