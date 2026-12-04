# Project Plan & System Architecture: Telegram Gaming Top-up & Digital Products Platform

**Product Topology:** 1 Web Administration Dashboard · 1 Main Customer Telegram Bot · Multiple Group Order Fulfillment Bots  
**Target Stack:** Next.js 15 (App Router) · NestJS 11 · MongoDB 7+ (Replica Set) · Redis 7+ (BullMQ & FSM State)  
**Target Timeline:** 20 Days | **Language:** English-only v1 (centralized copy dictionary)  
**Deployment Target:** Single Linux VPS via Docker Compose + Pre-installed Traefik Reverse Proxy (TLS)  

---

## 1. System Overview & Core Pillars

This platform is an automated Telegram digital product sales system for gaming top-ups, game keys, gift cards, and loaded digital accounts, built across **three dedicated operational surfaces**:

- **1 Web Administration Dashboard (`apps/admin` — Next.js 15 App Router):** Unified control plane for executive KPIs, catalog & custom emoji management, encrypted stock vault, order & exception handling, customer CRM, payment reconciliation, **Order Bot & Fulfillment Group routing**, granular RBAC, support ticketing, and audit/financial reporting.
- **1 Main Customer Telegram Bot (`apps/api/src/modules/bots/customer-bot`):** Single public-facing Telegram bot where customers onboard (`/start`) with an automatically provisioned `0.0000 USDT` wallet, top up balances, browse custom-emoji catalogs, submit dynamic multi-step order inputs, track orders, manage referrals, and open support tickets.
- **Multiple Group Order Bots (`apps/api/src/modules/bots/order-bots`):** Multiple independent Telegram bots dynamically registered and managed from the Admin Dashboard (`order_bots` collection + `OrderBotRegistryService`). Different Telegram fulfillment groups bind to their assigned Order Bot so manual order cards, exclusive operator claim locks, private credential DMs, and OTP relays operate isolated per group/department without restarting the server.

### Core Architectural Pillars

1. **Account-First Customer Bot (`customer-bot`)**: Opening the Main Customer Bot immediately provisions a persistent customer account and `0.0000 USDT` wallet (`telegramId`, unique `referralCode`, immutable `referredBy`). Customers fund their wallet first and purchase all products strictly from wallet balance.
2. **Multi-Bot Triple Fulfillment Engine (`fulfillment` + `order-bots`)**: Routes each product to Automated API Top-ups (`AUTO_API`), Atomic Multi-Quantity Stock Delivery (`AUTO_STOCK`), or Exclusive Multi-Staff Telegram Group Fulfillment (`MANUAL_GROUP`) dispatched through the target group's assigned Order Bot with cross-bot OTP relay back to the Main Customer Bot.
3. **Non-Custodial / Read-Only Crypto Wallet Top-up & Ledger (`payments`, `wallet`, `referrals`)**: Automated wallet funding verification via **Binance Pay (Regular Read-Only SAPI)**, **Bybit Pay (Regular Master Read-Only V5)**, and **BEP-20 (`USDT` on BSC)**, backed by an immutable `Decimal128` ledger and a 1% referral commission engine.
4. **Web Administration Dashboard (`apps/admin`)**: Full RBAC-enforced Next.js interface managing all catalogs, encrypted stock, multi-bot routing, orders, payments, staff, and reports.

### Scope Boundaries (Excluded from v1)

To protect system reliability and the 20-day schedule, the following features are explicitly out of scope for v1:
- Mass promotional broadcasts or marketing blast tools
- Coupon codes, discount vouchers, or promo engines
- Multi-tier VIP or reseller pricing levels
- Fiat payment gateways, Telegram Stars, or top-up APIs beyond `PUBG Auto Top-up` and `Free Fire BD`
- Multi-language UI (copy is centralized in English templates for v1)

---

## 2. System Architecture & Technology Stack

### 2.1 High-Level Architecture

The system uses a **Modular Monolith + Dedicated Worker** architecture inside a `pnpm` + Turborepo monorepo. The NestJS HTTP/Bot server handles REST APIs (`/api/v1/*`), the Main Customer Bot webhook (`/webhooks/telegram/customer`), dynamic Order Bot webhooks (`/webhooks/telegram/order-bot/:botId`), and optional top-up vendor callbacks. A dedicated NestJS Worker process consumes BullMQ queues for Binance/Bybit read-only polling, BEP-20 BSC verification, API top-up dispatch, per-bot rate-limited Telegram messaging, 24-hour credential purges, and CSV exports.

- **First-Party Auth Cookie Proxy:** `apps/admin` (Next.js 15) proxies `/api/v1/*` requests server-side to Fastify (`INTERNAL_API_URL`), keeping `httpOnly; Secure; SameSite=Lax` JWT access and refresh cookies strictly first-party across `localhost`, raw IPs, or separate subdomains.
- **Cross-Process Bot Sync & Local Polling Mode:** `OrderBotRegistryService` synchronizes dynamic Order Bot lifecycle mutations (`add`, `rotate`, `deactivate`) across `API` (`main.ts`) and `Worker` (`worker.ts`) via **Redis Pub/Sub (`order-bots:events`) + MongoDB reload**, and supports `BOT_MODE=polling|webhook` so local development runs without public HTTPS webhook tunnels.
- **Empty-DB Bootstrap (`BootstrapService`):** On startup, when `staff_users` is empty (`count === 0`) and `INITIAL_ADMIN_EMAIL` / `INITIAL_ADMIN_PASSWORD` are configured, `BootstrapService` automatically seeds the initial `SUPER_ADMIN` account and initializes the singleton `system_settings` document.

```mermaid
flowchart TB
    subgraph External_Actors["External Actors & Channels"]
        Cust["Customers (Telegram App)"]
        Ops["Fulfillment Staff (Multiple Telegram Groups)"]
        Staff["Admin / Finance / Support Staff (Browser)"]
    end

    subgraph Edge["Reverse Proxy & TLS"]
        Proxy["Traefik Reverse Proxy (Pre-installed on Server: HTTPS + Rate Limiting)"]
    end

    subgraph Apps["Application Layer (pnpm Monorepo)"]
        Admin["apps/admin — 1 Web Admin Dashboard (Next.js 15 App Router)"]
        API["apps/api — NestJS 11 HTTP, Webhooks, Customer Bot & OrderBotRegistry"]
        Worker["apps/api (Worker Mode) — NestJS + BullMQ Consumers"]
    end

    subgraph Data["Data & State Layer"]
        Mongo["MongoDB 7+ Replica Set rs0 (Mongoose 8 + ACID Transactions)"]
        Redis["Redis 7+ (BullMQ Queues, Distributed Locks, Bot Session FSM)"]
    end

    subgraph Integrations["External Services, Multi-Bot API & Read-Only Gateways"]
        TgCustBot["1 Main Customer Bot (Telegram Bot API)"]
        TgOrderBots["Multiple Order Bots 1..N (Telegram Bot API)"]
        TopupAPI["Top-up APIs (PUBG Auto Top-up, Free Fire BD)"]
        Binance["Binance Read-Only SAPI (/sapi/v1/pay/transactions)"]
        Bybit["Bybit Master Read-Only V5 (/v5/asset/deposit/query-internal-record)"]
        BSC["BNB Smart Chain (BSC JSON-RPC Nodes)"]
    end

    Cust --> TgCustBot
    Ops --> TgOrderBots
    TgCustBot -->|"Webhook /webhooks/telegram/customer"| Proxy
    TgOrderBots -->|"Dynamic Webhook /webhooks/telegram/order-bot/:botId"| Proxy
    TopupAPI -->|"Optional Callback /webhooks/topup/*"| Proxy
    Staff --> Proxy

    Proxy -->|"Dashboard UI & /api/v1 Proxy"| Admin
    Proxy -->|"REST /api/v1 & Webhooks"| API
    Admin -->|"Server Proxy /api/v1 (First-Party httpOnly JWT)"| API

    API --> Mongo
    API --> Redis
    Worker --> Mongo
    Worker --> Redis

    API -->|"Instant Verify Fallback"| Binance
    API -->|"TxID + Sender UID Lookup"| Bybit
    Worker -->|"15-20s Note Match Polling"| Binance
    Worker -->|"eth_getTransactionReceipt / Logs"| BSC
    Worker -->|"Top-up Dispatch & Status Poll"| TopupAPI
    Worker -->|"Customer DMs, Receipts & OTP Prompts"| TgCustBot
    Worker -->|"Group Cards & Claiming Operator DMs"| TgOrderBots
```

### 2.2 Technology Stack Choices

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Admin Frontend** | Next.js 15 (App Router), TypeScript, Tailwind CSS, `shadcn/ui`, TanStack Query v5, TanStack Table v8, React Hook Form + Zod, Recharts | Fast SSR/CSR hybrid admin UX, strict form validation shared with backend DTOs, rich data tables for orders/stock/ledger, and analytics charts. |
| **Backend & Multi-Bot Engine** | NestJS 11 (Fastify adapter), `grammY` + `@grammyjs/conversations` (Redis storage), `OrderBotRegistryService`, `class-validator`, `decimal.js`, `pino` | Clean modular boundaries, dynamic in-memory `grammY` bot registry loading `N` Order Bots from MongoDB (synced across processes via Redis Pub/Sub `order-bots:events`, supporting `BOT_MODE=polling\|webhook`), resilient FSM state, and exact financial math. |
| **Database** | MongoDB 7+ (**Mandatory Replica Set `rs0`**) + `@nestjs/mongoose` (Mongoose 8) | **Replica Set is required** for MongoDB multi-document ACID transactions (`session.withTransaction`) across wallet debits, atomic stock claims, refunds, and referral clawbacks. |
| **Queues & Cache** | Redis 7+ + BullMQ (`@nestjs/bullmq`) | Reliable retries/backoff for external top-up APIs, 15–20s Binance polling, BSC RPC confirmation checks, per-bot rate-limit pacing (`< 25 msg/sec`), and 20-min SLA timers. |
| **Security & Crypto** | Argon2id (`argon2`), JWT (Access + Refresh in `httpOnly` cookies), AES-256-GCM (Node `crypto`), `ethers` v6 (BSC ABI decoding) | Industry-standard password hashing, XSS-resistant auth cookies, encrypted bot tokens, stock payloads & customer credentials at rest, and verified EVM log parsing. |
| **Infra & Ops** | Docker & Docker Compose, Traefik (pre-installed reverse proxy + TLS), automated encrypted `mongodump` backups to S3/R2, Sentry | Single-VPS containerized deployment integrating with host Traefik via Docker labels, automatic HTTPS, point-in-time recovery, and critical error alerting. |

### 2.3 Monorepo Directory Structure

```text
project-root/
├── apps/
│   ├── api/                          # NestJS 11 Backend + Multi-Bot Engine + BullMQ Workers
│   │   ├── src/
│   │   │   ├── main.ts               # HTTP + Customer Webhook + Dynamic OrderBot Webhooks
│   │   │   ├── worker.ts             # Standalone BullMQ worker entrypoint
│   │   │   ├── common/               # Guards, RBAC decorators, AES-256-GCM crypto, Decimal128 helpers, Pino logger
│   │   │   └── modules/
│   │   │       ├── auth/             # Staff JWT auth, refresh tokens, optional TOTP 2FA
│   │   │       ├── staff/            # Staff CRUD, Role, Telegram ID whitelist & Operator refund cap
│   │   │       ├── users/            # Customer CRM, restrict/block, search
│   │   │       ├── catalog/          # Categories, Products, Packages, Custom Emoji & Input Schema
│   │   │       ├── stock/            # Encrypted Stock Vault, bulk upload, multi-qty atomic claim
│   │   │       ├── orders/           # Order lifecycle, state machine, refund & 24h credential purge
│   │   │       ├── fulfillment/      # AUTO_API adapters, AUTO_STOCK handler, MANUAL_GROUP dispatcher
│   │   │       ├── wallet/           # Immutable ledger, atomic debit/credit, negative-balance clawback support
│   │   │       ├── referrals/        # Referral code attribution, 1% credit & refund clawback
│   │   │       ├── payments/         # Binance Read-Only, Bybit Read-Only, BEP-20 BSC verifier
│   │   │       ├── bots/
│   │   │       │   ├── customer-bot/ # 1 Main Customer Bot (centralized copy, dynamic FSM, OTP prompt)
│   │   │       │   └── order-bots/   # OrderBotRegistryService, dynamic webhooks, group locks, operator DM
│   │   │       ├── support/          # Customer support tickets (bot + admin + staff group alerts)
│   │   │       ├── reports/          # Aggregation pipelines & CSV exports
│   │   │       ├── settings/         # Live operational config (system_settings) + empty-DB bootstrap
│   │   │       └── audit/            # Immutable admin_audit_logs writer & viewer
│   │   └── test/                     # Unit, integration (mongodb-memory-server RS), concurrency tests
│   └── admin/                        # 1 Web Admin Dashboard (Next.js 15 App Router)
│       └── src/
│           ├── app/
│           │   ├── (auth)/login/
│           │   └── (dashboard)/
│           │       ├── overview/
│           │       ├── catalog/
│           │       ├── stock/
│           │       ├── orders/
│           │       ├── users/
│           │       ├── payments/
│           │       ├── fulfillment-groups/   # Manages Order Bots (tokens/webhooks) & Group routing
│           │       ├── support/
│           │       ├── reports/
│           │       ├── staff/
│           │       ├── audit-logs/
│           │       └── settings/
│           ├── components/
│           └── lib/                  # API client, RBAC gate hooks, query hooks
├── packages/
│   └── shared/                       # Shared enums, RBAC permission constants, Zod schemas, USDT formatters
├── docs/
│   └── superpowers/
│       └── plans/                    # Per-phase Superpowers TDD implementation plans
├── infra/
│   ├── docker-compose.yml            # Local dev MongoDB (rs0) + Redis (loopback-bound)
│   ├── docker-compose.prod.yml       # Prod stack (rs0, Redis, API, Worker, Admin) + Traefik labels
│   ├── mongo-init-rs.js              # Replica set initialization script
│   └── scripts/backup-mongo.sh       # Encrypted daily mongodump upload
├── package.json
├── pnpm-workspace.yaml
└── turbo.json
```

---

## 3. MongoDB Data Model & Schema Architecture

### 3.1 Monetary Precision, Balance Rules & Encryption

- **Single Base Currency (`USDT`):** Every monetary field (`walletBalance`, `price`, `costPrice`, `amount`, `totalAmount`, `refundedAmount`, `requestedAmount`, `creditedAmount`, `balanceBefore`, `balanceAfter`, `minDepositUsdt`) is denominated strictly in `USDT`, stored as `Schema.Types.Decimal128`, and computed via `decimal.js` (4-decimal scale, `0.0001`). Floating-point `number` math is prohibited for monetary values.
- **Negative Balance Guard:** Normal product purchases strictly enforce `walletBalance >= totalAmount`. Only **1% referral clawbacks** (triggered when a previously `COMPLETED` order is fully or partially refunded) and explicit **Admin Debits** may take `walletBalance` below `0`, preventing referral-farming exploits. Subsequent deposits or commissions automatically settle negative balances first.
- **ACID Transactions:** All wallet debits, multi-item stock claims, deposit credits, order refunds, and referral credits/clawbacks execute inside MongoDB multi-document ACID transactions (`session.withTransaction`).
- **Encryption at Rest & 24-Hour Credential Purge:** Order Bot tokens (`order_bots.tokenEncrypted`), Order Bot webhook secrets (`order_bots.webhookSecretEncrypted`), digital stock payloads (`stock_items.payloadEncrypted`), sensitive customer inputs (`orders.customerInputsEncrypted`, including relayed OTP/credential replies), and delivered credentials (`orders.deliveryDataEncrypted`) use `AES-256-GCM` (`DATA_ENCRYPTION_KEY`). A daily scheduled cleanup job permanently wipes `orders.customerInputsEncrypted` **24 hours after an order reaches `COMPLETED`, `REFUNDED`, or `REJECTED_NO_REFUND`**, while preserving `orders.deliveryDataEncrypted` (purchased codes/accounts) in customer order history. Cryptographic secrets (`DATA_ENCRYPTION_KEY`, JWT secrets) and external API credentials (Binance/Bybit read-only keys, BSC RPC URLs, Main Customer Bot token) remain strictly in `.env`.

### 3.2 Core Collections & Indexes

| Collection | Core Fields | Critical Indexes & Constraints |
| :--- | :--- | :--- |
| **`users`** | `telegramId` (string), `username`, `firstName`, `lastName`, `walletBalance` (`Decimal128`, default `0`), `referralCode` (string), `referredBy` (`ObjectId` ref `users`, nullable, immutable), `referralStats` (`{ totalReferred, totalEarned }`), `status` (`ACTIVE` \| `RESTRICTED` \| `BLOCKED`), `restrictionReason`, `lastActiveAt` | `{ telegramId: 1 }` (**unique**), `{ referralCode: 1 }` (**unique**), `{ referredBy: 1 }`, `{ status: 1, createdAt: -1 }` |
| **`staff_users`** | `email`, `name`, `passwordHash` (Argon2id), `role` (`SUPER_ADMIN` \| `MANAGER` \| `FINANCE` \| `OPERATOR` \| `SUPPORT`), `telegramUserId` (string, nullable — whitelists group actions), `operatorAutoRefundCap` (`Decimal128`, nullable), `customPermissions` (`string[]`), `totpSecretEncrypted`, `isTotpEnabled`, `isActive`, `lastLoginAt` | `{ email: 1 }` (**unique**), `{ telegramUserId: 1 }` (**unique sparse**), `{ role: 1, isActive: 1 }` |
| **`order_bots`** | `name` (e.g., `"PUBG Order Bot"`, `"Yalla Login Bot"`), `botTelegramId` (string), `botUsername` (string, resolved via `getMe()`), `tokenEncrypted` (AES-256-GCM, write-only), `webhookSecretEncrypted` (AES-256-GCM), `status` (`ACTIVE` \| `INACTIVE` \| `WEBHOOK_ERROR`), `lastHealthCheckAt` | `{ botTelegramId: 1 }` (**unique**), `{ botUsername: 1 }` (**unique**), `{ status: 1 }` |
| **`fulfillment_groups`** | `name`, `orderBotId` (`ObjectId` ref `order_bots` — Order Bot assigned to post & handle orders in this group), `telegramChatId` (string), `messageThreadId` (number, optional forum topic), `assignedCategoryIds` (`ObjectId[]`), `isActive` | `{ telegramChatId: 1, messageThreadId: 1 }` (**unique**), `{ orderBotId: 1 }`, `{ assignedCategoryIds: 1 }` |
| **`categories`** | `parentId` (`ObjectId` ref `categories`, nullable), `name`, `slug`, `customEmojiId`, `fallbackEmoji`, `sortOrder`, `defaultFulfillmentGroupId` (`ObjectId` ref `fulfillment_groups`), `isActive` | `{ slug: 1 }` (**unique**), `{ parentId: 1, sortOrder: 1 }` |
| **`products`** | `categoryId` (`ObjectId` ref `categories`), `name`, `slug`, `customEmojiId`, `fallbackEmoji`, `description`, `productType` (`API_TOPUP` \| `MANUAL_DIRECT` \| `DIGITAL_STOCK` \| `GIFT_CARD` \| `LOADED_ACCOUNT`), `fulfillmentMode` (`AUTO_API` \| `AUTO_STOCK` \| `MANUAL_GROUP`), `fulfillmentGroupId` (nullable override), `apiProviderConfig` (`{ providerKey, externalProductId, region, supportsNicknameCheck }`), `inputSchema` (`[{ key, label, type, required, validationRegex, placeholder, isSensitive, stepOrder }]`), `referralCommissionEnabled` (boolean, default `true`), `autoRefundOnApiReject` (boolean, default `true`), `isActive`, `sortOrder` | `{ slug: 1 }` (**unique**), `{ categoryId: 1, isActive: 1, sortOrder: 1 }`, `{ fulfillmentMode: 1 }` |
| **`packages`** | `productId` (`ObjectId` ref `products`), `name`, `customEmojiId`, `fallbackEmoji`, `price` (`Decimal128` in USDT), `costPrice` (`Decimal128` in USDT), `apiPackageCode`, `regionLabel`, `stockCountCached` (number), `minQuantity` (default `1`), `maxQuantity` (default `1` for `AUTO_API`/`MANUAL_GROUP`, configurable e.g. `10` for `AUTO_STOCK`), `isActive`, `sortOrder` | `{ productId: 1, isActive: 1, sortOrder: 1 }` |
| **`stock_items`** | `productId`, `packageId`, `payloadEncrypted` (AES-256-GCM), `payloadHash` (SHA-256 of normalized plaintext), `status` (`AVAILABLE` \| `RESERVED` \| `SOLD` \| `INVALID`), `orderId` (`ObjectId` ref `orders`, nullable), `uploadedByStaffId`, `assignedAt` | `{ payloadHash: 1 }` (**unique** — prevents duplicate stock uploads), `{ orderId: 1 }` (**non-unique sparse** — supports multi-quantity orders claiming `N` items), `{ packageId: 1, status: 1, createdAt: 1 }` |
| **`orders`** | `orderCode` (e.g., `ORD-20261204-8F2A`), `idempotencyKey`, `userId`, `productId`, `packageId`, `quantity` (int `>= 1`), `unitPrice` (`Decimal128`), `totalAmount` (`Decimal128`), `refundedAmount` (`Decimal128`, default `0`), `refundedQuantity` (number, default `0`), `customerInputsPlain` (non-sensitive e.g. Player ID + resolved Nickname), `customerInputsEncrypted` (sensitive e.g. login/OTP + relayed replies, purged 24h after terminal completion/refund), `customerInputsPurgedAt` (Date, nullable), `fulfillmentMode`, `status` (`PAID` \| `PROCESSING_API` \| `QUEUED_MANUAL` \| `IN_PROGRESS_MANUAL` \| `FAILED_PENDING_REFUND` \| `COMPLETED` \| `PARTIALLY_REFUNDED` \| `REFUNDED` \| `REJECTED_NO_REFUND`), `assignedGroupId`, `assignedOrderBotId` (`ObjectId` ref `order_bots`, nullable), `groupMessageId`, `claimedByOperatorTelegramId`, `claimedByStaffId`, `claimedAt`, `awaitingCustomerInfo` (boolean, default `false`), `customerInfoRequestedAt` (Date, nullable), `customerInfoPromptType` (`OTP` \| `CREDENTIALS` \| `CUSTOM`, nullable), `slaPausedDurationMs` (number, default `0`), `slaWarnedAt`, `deliveryDataEncrypted`, `externalApiRef`, `failureReason`, `referralCommissionPaid` (boolean), `referralCommissionClawedBack` (boolean), `statusTimeline` (`[{ status, actor, note, at }]`) | `{ orderCode: 1 }` (**unique**), `{ idempotencyKey: 1 }` (**unique**), `{ userId: 1, createdAt: -1 }`, `{ status: 1, fulfillmentMode: 1, createdAt: 1 }`, `{ assignedOrderBotId: 1, status: 1 }`, `{ status: 1, claimedAt: 1 }`, `{ status: 1, updatedAt: 1, customerInputsPurgedAt: 1 }`, `{ externalApiRef: 1 }` (**sparse**) |
| **`wallet_transactions`** | `txCode`, `userId`, `type` (`DEPOSIT` \| `PURCHASE_DEBIT` \| `REFUND_CREDIT` \| `REFERRAL_COMMISSION` \| `REFERRAL_CLAWBACK` \| `ADMIN_CREDIT` \| `ADMIN_DEBIT`), `amount` (`Decimal128`), `balanceBefore` (`Decimal128`), `balanceAfter` (`Decimal128`), `referenceType` (`ORDER` \| `DEPOSIT` \| `REFERRAL` \| `ADMIN_ADJUSTMENT`), `referenceId`, `idempotencyKey`, `performedByStaffId`, `note`, `createdAt` | `{ txCode: 1 }` (**unique**), `{ idempotencyKey: 1 }` (**unique** — prevents double credits/refunds/commissions/clawbacks), `{ userId: 1, createdAt: -1 }`, `{ type: 1, createdAt: -1 }` |
| **`deposits`** | `depositCode` (e.g. `DEP-8F2A`), `userId`, `method` (`BINANCE_PAY_RO` \| `BYBIT_PAY_RO` \| `BEP20_USDT`), `requestedAmount` (`Decimal128`, nullable / informational), `creditedAmount` (`Decimal128`), `network` (`BSC`), `tokenContract`, `receivingAddress`, `senderAccountId` (Binance `payerInfo.binanceId` or Bybit `fromMemberId`), `providerOrderId` (Binance `orderId`), `providerTxId` (Binance `transactionId` or Bybit `txID`), `txHash` (BSC lowercase), `blockNumber`, `confirmations`, `status` (`PENDING` \| `CONFIRMING` \| `VERIFIED_CREDITED` \| `EXPIRED` \| `EXCEPTION`), `exceptionCode` (`NON_USDT_ASSET` \| `EXPIRED_LOOKBACK` \| `BELOW_MIN_DEPOSIT` \| `SENDER_MISMATCH` \| `OTHER`, nullable), `verifiedAt`, `reconciledByStaffId`, `exceptionReason`, `expiresAt` | `{ depositCode: 1 }` (**unique**), `{ providerTxId: 1 }` (**unique sparse**), `{ providerOrderId: 1 }` (**unique sparse**), `{ txHash: 1 }` (**unique sparse** — global replay lock), `{ userId: 1, createdAt: -1 }`, `{ status: 1, method: 1, expiresAt: 1 }` |
| **`support_tickets`** | `ticketCode`, `userId`, `topic` (`ORDER` \| `DEPOSIT` \| `WALLET` \| `DELIVERY` \| `FAILED_TX` \| `OTHER`), `relatedOrderId`, `relatedDepositId`, `status` (`OPEN` \| `IN_PROGRESS` \| `RESOLVED` \| `CLOSED`), `assignedStaffId`, `messages` (`[{ senderType: 'CUSTOMER' \| 'STAFF', senderId, text, attachments: [{ telegramFileId, mimeType, fileName, mediaType: 'PHOTO' \| 'DOCUMENT' }], at }]`) — max **3 concurrent open (`OPEN` \| `IN_PROGRESS`) tickets per user** | `{ ticketCode: 1 }` (**unique**), `{ userId: 1, status: 1 }`, `{ status: 1, updatedAt: -1 }` |
| **`system_settings`** | `key` (`'global'`), `maintenanceMode` (boolean, default `false`), `maintenanceMessage` (string), `minDepositUsdt` (`Decimal128`, default `1.0000`), `binanceNoteGraceMinutes` (number, default `120`), `depositLookbackHours` (number, default `24`), `binancePayId` (string), `bybitUid` (string), `bep20ReceivingAddress` (string), `manualSlaMinutes` (number, default `20`), `customerOtpReminderMinutes` (number, default `10`), `customerOtpTimeoutMinutes` (number, default `30`), `maxOpenTicketsPerUser` (number, default `3`), `staffSupportGroupChatId` (string, nullable), `opsAlertChatId` (string, nullable), `updatedByStaffId` (`ObjectId`, nullable), `updatedAt` | `{ key: 1 }` (**unique**) |
| **`admin_audit_logs`** | `staffId`, `staffEmail`, `action`, `module`, `targetId`, `beforeSnapshot` (`Mixed`), `afterSnapshot` (`Mixed`), `ipAddress`, `userAgent`, `createdAt` | `{ createdAt: -1 }`, `{ staffId: 1, createdAt: -1 }`, `{ module: 1, targetId: 1 }` |

---

## 4. Complete Feature & Workflow Architecture

### 4.1 1 Main Customer Bot & Custom Emoji Engine

- **Automatic Account Creation (`/start`):**
  - Opening the Main Customer Bot with `/start` or `/start ref_<CODE>` immediately registers (or loads) the customer's account tied to their `telegramId` with an initialized `0.0000 USDT` wallet.
  - Referral attribution (`referredBy`) is resolved **only at initial registration**, blocking self-referrals and circular chains; once saved, it is permanent.
  - Accounts set to `RESTRICTED` or `BLOCKED` are denied new orders and deposits with an informational notice.
- **Custom Emoji Engine & Pure-Text Catalog Cards:**
  - Categories, Products, and Packages each store `customEmojiId` + a mandatory Unicode `fallbackEmoji`.
  - Message cards format in HTML (`parse_mode: "HTML"`) using `<tg-emoji emoji-id="${id}">${fallback}</tg-emoji>` when configured, while inline keyboard button labels always use standard Unicode `fallbackEmoji` for universal Telegram client compatibility.
  - **HTTP `400` Entity/Emoji Safety:** An outbound HTML send/edit wrapper catches Telegram `400` custom-emoji or entity errors, automatically strips `<tg-emoji>` tags down to their inner `fallbackEmoji` text, and retries once so store navigation never fails if custom emoji permissions are missing or invalid.
  - **Pure HTML Text Navigation:** Storefront catalog browsing uses pure HTML text + `<tg-emoji>` cards (no product images in v1) to guarantee instant, flicker-free `editMessageText` transitions.
- **Main Bot Navigation:**
  - `🛒 Browse Store`: Category -> Subcategory -> Product -> Package selection with live `USDT` pricing and stock badges.
  - `💳 Wallet & Top Up`: Live `USDT` balance, Binance / Bybit / BEP-20 top-up flows, Wallet Ledger, and Deposit History.
  - `📦 My Orders`: Paginated order list showing status timeline and delivered codes/accounts (`deliveryDataEncrypted`).
  - `🤝 Referral Program`: Shareable `/start ref_...` link, referred user count, and lifetime 1% commission earnings.
  - `🛟 Customer Support`: Guided ticket flow linked to recent Orders or Deposits.

#### Supported Product Taxonomy

| Segment | Product / Category | `productType` | Default `fulfillmentMode` | Dynamic `inputSchema` / Regional Variants |
| :--- | :--- | :--- | :--- | :--- |
| **Core Top-ups** | PUBG Auto Top-up | `API_TOPUP` | `AUTO_API` | `player_id` (numeric regex), optional nickname pre-check |
| **Core Top-ups** | PUBG CN Web | `MANUAL_DIRECT` | `MANUAL_GROUP` | `player_id` / `qq_wechat_info` |
| **Core Top-ups** | PUBG Card | `DIGITAL_STOCK` / `MANUAL_DIRECT` | `AUTO_STOCK` or `MANUAL_GROUP` | None (code) or `player_id` |
| **Core Top-ups** | PUBG Subscription | `MANUAL_DIRECT` | `MANUAL_GROUP` | `player_id` / `login_credentials` (`isSensitive: true`) |
| **Core Top-ups** | Free Fire BD | `API_TOPUP` | `AUTO_API` | `player_uid` (numeric regex), optional nickname pre-check |
| **Core Top-ups** | Mobile Legends Myanmar | `MANUAL_DIRECT` | `MANUAL_GROUP` | `user_id` + `zone_id` |
| **Core Top-ups** | Mobile Legends Global | `MANUAL_DIRECT` | `MANUAL_GROUP` | `user_id` + `zone_id` |
| **Taxonomy Details** | Clash of Clans | `MANUAL_DIRECT` | `MANUAL_GROUP` | `player_tag` or `supercell_email` + OTP relay |
| **Taxonomy Details** | Clash Royale | `MANUAL_DIRECT` | `MANUAL_GROUP` | `player_tag` or `supercell_email` + OTP relay |
| **Taxonomy Details** | Brawl Stars | `MANUAL_DIRECT` | `MANUAL_GROUP` | `player_tag` or `supercell_email` + OTP relay |
| **Taxonomy Details** | Call of Duty Mobile | `MANUAL_DIRECT` | `MANUAL_GROUP` | `player_uid` / `activision_login` (`isSensitive: true`) |
| **Taxonomy Details** | Yalla Ludo Mail Login | `MANUAL_DIRECT` | `MANUAL_GROUP` | `email` + `password` (`isSensitive: true`) + OTP relay |
| **Taxonomy Details** | Yalla Ludo Yalla Chat | `MANUAL_DIRECT` | `MANUAL_GROUP` | `yalla_id` |
| **Game Keys & Stock** | PUBG | `DIGITAL_STOCK` | `AUTO_STOCK` | Multi-qty (`1..maxQuantity`), instant code delivery |
| **Game Keys & Stock** | Free Fire MENA | `DIGITAL_STOCK` | `AUTO_STOCK` | Multi-qty (`1..maxQuantity`), instant code delivery |
| **Game Keys & Stock** | Free Fire UC BD | `DIGITAL_STOCK` | `AUTO_STOCK` | Multi-qty (`1..maxQuantity`), instant code delivery |
| **Game Keys & Stock** | Yalla Ludo Diamonds | `DIGITAL_STOCK` | `AUTO_STOCK` | Multi-qty (`1..maxQuantity`), instant code delivery |
| **Game Keys & Stock** | Yalla Ludo Gold | `DIGITAL_STOCK` | `AUTO_STOCK` | Multi-qty (`1..maxQuantity`), instant code delivery |
| **Gift Cards** | Apple, Xbox, PSN, Roblox, Xbox Live, Steam, Razer Gold | `GIFT_CARD` | `AUTO_STOCK` | Multi-qty (`1..maxQuantity`), instant code delivery per value/region |
| **Loaded Accounts** | iTunes (`US`, `AUD`, `SAR`) | `LOADED_ACCOUNT` | `AUTO_STOCK` | Regional packages (`US`, `AUD`, `SAR`); delivers encrypted email/password |
| **Loaded Accounts** | Xbox (`USA`, `EUR`, `CAD`) | `LOADED_ACCOUNT` | `AUTO_STOCK` | Regional packages (`USA`, `EUR`, `CAD`) |
| **Loaded Accounts** | PSN (`USA`, `Italy`, `UK`) | `LOADED_ACCOUNT` | `AUTO_STOCK` | Regional packages (`USA`, `Italy`, `UK`) |
| **Loaded Accounts** | Roblox (`US`) | `LOADED_ACCOUNT` | `AUTO_STOCK` | Regional package (`US`) |
| **Loaded Accounts** | Razer (`US`, `Global`, `CN`) | `LOADED_ACCOUNT` | `AUTO_STOCK` | Regional packages (`US`, `Global`, `CN`) |

> All categories, products, packages, `USDT` prices, availability, `inputSchema` steps, and fulfillment modes are editable from the Next.js Admin Dashboard.

### 4.2 Wallet-First Purchase Flow & Multi-Bot Fulfillment Pipelines

```mermaid
flowchart LR
    Select["Customer Selects Package on Main Customer Bot"] --> CheckBal{"walletBalance >= totalAmount?"}
    CheckBal -->|No| PromptTopup["No Order Created -> Prompt Top Up Wallet (Shortfall Shown)"]
    CheckBal -->|Yes| HasInputs{"Product Has inputSchema?"}

    HasInputs -->|Yes| FSM["Multi-Step FSM Collects Inputs (+ Nickname Check if Supported)"]
    HasInputs -->|No| Confirm["Show Order Summary & Confirm Button"]
    FSM --> Confirm

    Confirm --> TxStart["MongoDB ACID Tx: Debit Wallet + Create Order + Ledger Entry"]
    TxStart --> Route{"Fulfillment Mode"}

    Route -->|"AUTO_STOCK"| ClaimStock["Same ACID Tx: Claim N AVAILABLE stock_items -> SOLD"]
    ClaimStock --> Complete["Mark COMPLETED + Credit 1% Referral + Deliver via Main Bot"]

    Route -->|"AUTO_API"| EnqueueAPI["Queue BullMQ: fulfillment-api"]
    EnqueueAPI --> CallProvider["Provider Adapter (PUBG / Free Fire BD)"]
    CallProvider -->|Success| Complete
    CallProvider -->|"Explicit Reject"| AutoRefund["ACID Tx: Mark REFUNDED + Credit Wallet"]
    CallProvider -->|"Timeout / Ambiguous"| HoldPoll["Hold PROCESSING_API -> Poll Status -> Admin Exception Queue"]

    Route -->|"MANUAL_GROUP"| ResolveBot["Resolve Target Group & Assigned Order Bot (1..N)"]
    ResolveBot --> PostGroup["Assigned Order Bot Posts Card to Group (Sensitive Fields Masked)"]
    PostGroup --> ClaimOp["Whitelisted Staff Clicks Claim -> Atomic Exclusive Lock"]
    ClaimOp --> SendSecretDM["Assigned Order Bot DMs Credentials (or Deep-Link) to Claimer Only"]
    SendSecretDM --> NeedOTP{"Needs Customer OTP/Info?"}
    NeedOTP -->|Yes| Relay["Private Cross-Bot Relay: Main Bot <-> Order Bot Claimer DM"]
    Relay --> OpAction
    NeedOTP -->|No| OpAction["Claiming Operator: Mark Completed or Fail & Refund"]
    OpAction -->|Completed| Complete
    OpAction -->|"Fail & Refund"| CapCheck{"Amount <= Operator Cap?"}
    CapCheck -->|Yes| AutoRefund
    CapCheck -->|No| PendingRefund["Mark FAILED_PENDING_REFUND -> Admin/Finance Approval"]
```

1. **Wallet-First Guard & Multi-Step FSM (Main Customer Bot):**
   - Purchases always deduct from the customer's existing `USDT` wallet balance—there is **no unpaid `PENDING_PAYMENT` order state**. If `walletBalance < totalAmount`, the Main Customer Bot blocks checkout before creating an order and presents `[💳 Top Up Wallet]` showing the shortfall.
   - For products with `inputSchema`, `@grammyjs/conversations` collects and validates each field step-by-step. If `apiProviderConfig.supportsNicknameCheck` is enabled, an explicit upstream `"Player Not Found"` response blocks checkout and re-prompts the Player ID, while an upstream lookup timeout or `5xx` displays an explicit confirmation warning (`"⚠️ Nickname check unavailable right now — please double-check ID <id> before confirming"`) and still allows checkout confirmation.
   - Sensitive fields (`isSensitive: true`) are masked in confirmation summaries and encrypted via `AES-256-GCM`.

2. **Pipeline A — Automated API Top-up (`AUTO_API`):**
   - Strictly scoped to **PUBG Auto Top-up** and **Free Fire BD** (`quantity = 1`) via a pluggable `ITopupProviderAdapter` registry, built initially against deterministic Mock/Sandbox adapters (covering success, nickname check, explicit rejection, and `504` timeout/polling) until live vendor specs/credentials are plugged in.
   - BullMQ passes `orderCode` as vendor idempotency reference.
   - **Explicit rejections** immediately trigger an ACID wallet refund if `autoRefundOnApiReject` is true.
   - **Ambiguous timeouts** (`504` / connection drops) hold the order in `PROCESSING_API`, poll the vendor status endpoint, and escalate unresolved cases to the **Admin Exception Queue** before any refund to prevent double-loss.

3. **Pipeline B — Atomic Multi-Quantity Stock Delivery (`AUTO_STOCK`) & Refunds:**
   - Packages support selectable quantity (`1` up to `package.maxQuantity`, e.g., `10`).
   - Inside a single MongoDB ACID transaction, the backend debits `totalAmount` (`unitPrice * quantity`) and atomically claims `N` `AVAILABLE` `stock_items` (`status: 'AVAILABLE' -> 'SOLD'`, setting `orderId` and `assignedAt`).
   - If fewer than `N` `AVAILABLE` items exist, the entire transaction aborts with zero balance deducted, syncs `stockCountCached`, and notifies the user via the Main Customer Bot.
   - **Full & Item-Level Partial Refunds:** Admin `/orders` supports both full refunds (`REFUNDED`) and **item-level partial refunds** on multi-quantity orders (`PARTIALLY_REFUNDED`, crediting `K * unitPrice` and clawing back `roundDown4(refundAmount * 0.01)` referral commission). Refunded `stock_items` default to `INVALID` (requiring an explicit Admin override checkbox to restock as `AVAILABLE`).

4. **Pipeline C — Multiple Group Order Bots & Exclusive Staff Claim Lock (`MANUAL_GROUP`):**
   - `quantity` is fixed to `1`. The dispatcher resolves `assignedGroup` (`product.fulfillmentGroupId` -> `category.defaultFulfillmentGroupId` -> default group), looks up `assignedGroup.orderBotId` (`assignedOrderBotId`), and retrieves the live `grammY` bot instance from `OrderBotRegistryService`.
   - **Dynamic Multi-Bot Support:** Each Telegram fulfillment group can use its own dedicated Order Bot (e.g., `PUBG Order Bot`, `Yalla Login Bot`, `Supercell Order Bot`) or share one across multiple groups. Customers never interact with Order Bots—all customer communication stays on the 1 Main Customer Bot.
   - **Staff Whitelisting:** Every callback received on `/webhooks/telegram/order-bot/:botId` verifies `callbackQuery.from.id` matches an active `OPERATOR`, `MANAGER`, or `SUPER_ADMIN` `staff_users.telegramUserId`.
   - **Exclusive Atomic Claim Lock:** Multiple staff may sit in the same fulfillment group, but `[Claim Order]` executes an atomic compare-and-set (`{ _id: orderId, status: 'QUEUED_MANUAL', claimedByOperatorTelegramId: null }` -> `status: 'IN_PROGRESS_MANUAL', claimedByOperatorTelegramId: staffTgId`). Only the first click succeeds.
   - Immediately upon claim, **that group's Order Bot** edits the group card to `🔒 Claimed by @StaffName` (removing `[Claim Order]`) and delivers decrypted `isSensitive` login credentials **via private DM from that Order Bot strictly to the claiming operator**.
   - **First-Time Operator DM Handshake (`403` Guard):** Because Telegram blocks bots from DMing a user who has never started that specific bot, if the Order Bot receives `403 Forbidden`, it replies with an alert popup + one-tap deep-link (`https://t.me/<orderBotUsername>?start=cred_<orderId>`). The Order Bot's `/start` handler verifies `from.id === order.claimedByOperatorTelegramId` before sending the credentials.
   - **Lock Enforcement:** Every subsequent action button (`[Request OTP / Info]`, `[Mark Completed]`, `[Fail & Refund]`, `[Release]`) checks `callbackQuery.from.id === order.claimedByOperatorTelegramId`. Any other staff member clicking them receives an alert popup (`"Locked by @StaffName"`).
   - **Private Cross-Bot OTP / Info Relay & SLA Pause:** Clicking `[Request OTP / Info]` on **Order Bot X** offers quick presets (`🔢 Request OTP Code`, `🔑 Wrong Login — Send Correct Credentials`, `✍️ Custom Message`). The Main Customer Bot prompts the customer with an order-scoped `[📨 Reply for #ORD-...]` button so concurrent orders or browse sessions never collide. The customer's reply is appended to `orders.customerInputsEncrypted` (for 24-hour purge) and delivered **strictly to the claiming operator's private DM via Order Bot X**, updating the group card only with a non-sensitive timestamped notice (e.g., `"📩 Customer sent requested info at 14:22 UTC"`). While `awaitingCustomerInfo === true`, the 20-minute operator SLA timer pauses, the Main Customer Bot sends a 10-minute reminder, and after 30 minutes of customer silence the operator may `[Fail & Refund]`.
   - **Pre-Paid Terminal Invariant & Stuck Order Controls:** Claiming operators can click `[Release / Unclaim]` to return the order to `QUEUED_MANUAL`; `MANAGER` / `SUPER_ADMIN` can force-reassign in Telegram or Next.js Admin; a BullMQ delayed job triggers a **20-minute inactivity warning ping** (excluding `slaPausedDurationMs`) in the group if a claimed order remains open. Normal failures always refund (`REFUNDED` if `order.totalAmount <= staff.operatorAutoRefundCap`, otherwise `FAILED_PENDING_REFUND` for `FINANCE` / `MANAGER` / `SUPER_ADMIN` approval); `REJECTED_NO_REFUND` is restricted to `FINANCE` / `MANAGER` / `SUPER_ADMIN` with a mandatory fraud/TOS audit reason.

### 4.3 Wallet Ledger & 1% Referral Engine

- **Atomic Debit:** `users.findOneAndUpdate({ _id: userId, walletBalance: { $gte: amount }, status: 'ACTIVE' }, { $inc: { walletBalance: -amount } }, { session, new: true })`.
- **1% Referral Commission:**
  - Triggered **only when an order reaches `COMPLETED`** and `product.referralCommissionEnabled === true`.
  - Commission = `roundDown4(order.totalAmount * 0.01)` inside an ACID transaction (`idempotencyKey: "ref_comm:" + order._id`), incrementing the referrer's `walletBalance` and `referralStats.totalEarned`.
- **Post-Completion Refund Clawback:**
  - If a `COMPLETED` order whose referral commission was already paid is later refunded (fully or partially) by an Admin, the same ACID transaction writes a `REFERRAL_CLAWBACK` entry (`idempotencyKey: "ref_clawback:" + order._id + (refundSeq || "")`) and deducts `roundDown4(refundAmount * 0.01)` back from the referrer's `walletBalance`—allowing the referrer's balance to go negative if they already spent it.

### 4.4 Read-Only & On-Chain Wallet Top-Up Gateways

All three gateways operate **without custody of exchange withdrawal keys or hot-wallet private keys**, credit strictly `USDT` (`>= 1.0000 USDT` configurable via `system_settings.minDepositUsdt`), treat `requestedAmount` as optional/informational, and credit the **exact arrived `USDT` amount** (storing both `requestedAmount` and `creditedAmount`):
- **Sub-Minimum Transfers (`BELOW_MIN_DEPOSIT`):** Valid transfers matching a `depositCode` or submitted `TxHash`/`txID` that arrive below `minDepositUsdt` (e.g., due to withdrawal fees) are recorded as `EXCEPTION` (`exceptionCode: 'BELOW_MIN_DEPOSIT'`) and surfaced in Admin `/payments` + user notification rather than silently dropped.
- **Send-First & Grace Windows:** Binance Pay note auto-polling matches unclaimed `depositCode` notes within a **2-hour (`120m`) grace window** from `deposit.createdAt`. BEP-20 `TxHash`, Bybit `txID`, and Binance Order ID fallback accept valid transfers within the **last 24 hours** (even when `txTimestamp < deposit.createdAt`); valid transfers older than 24h route to `EXCEPTION` (`EXPIRED_LOOKBACK`) for Finance review.

| Method | User Flow in Main Customer Bot | Automated & Instant Verification | Duplicate & Exception Handling |
| :--- | :--- | :--- | :--- |
| **Binance Pay (Regular Read-Only SAPI)** | Bot generates `depositCode` (e.g., `DEP-8F2A`) and shows platform **Binance Pay ID** with instructions to paste `DEP-8F2A` in the Binance Pay **Note/Remark**. | **1. Auto-Poll:** BullMQ polls `GET /sapi/v1/pay/transactions` every **15–20s** and auto-credits incoming `USDT` transfers within the **2-hour grace window** whose `note` contains `depositCode`.<br>**2. Fallback (Forgot Note):** User clicks `[Verify by Order ID]` and enters **both** Binance `orderId` and **Sender Binance ID (`payerInfo.binanceId`)** for instant API verification (24-hour lookback). | Unique sparse indexes on `deposits.providerTxId` (`transactionId`), `deposits.providerOrderId` (`orderId`), and `wallet_transactions.idempotencyKey`. Non-`USDT`, sub-min, or `> 24h` transfers route to Admin Exceptions. |
| **Bybit Pay (Regular Master Read-Only V5)** | Bot shows platform **Bybit UID** and creates a `PENDING` deposit. (Bybit V5 internal deposit records have no note field.) | User submits **both** their **Sender Bybit UID (`fromMemberId`)** and **Internal Transfer `txID`**. Backend queries `GET /v5/asset/deposit/query-internal-record?txID=...` with a Master Read-Only API key and verifies `status === 2`, `coin === 'USDT'`, `createdTime` within **24-hour lookback**, and matching `fromMemberId`. | Unique sparse index on `deposits.providerTxId` (`txID`) prevents reuse; mismatching sender UID rejects hijacked screenshots (`SENDER_MISMATCH`). |
| **BEP-20 Wallet (BSC)** | Bot displays configured static **BEP-20 Receiving Address**, `BSC (BEP-20)` network, and `USDT` token notice. | User pastes `TxHash`. BullMQ worker calls BSC JSON-RPC (`eth_getTransactionReceipt` + `eth_blockNumber`) to verify `receipt.status === 1`, `confirmations >= 15`, block timestamp within **24-hour lookback**, `Transfer` log (`0xddf252ad...`) from official BSC-USD contract (`0x55d398326f99059fF775485246999027B3197955`), `to === receivingAddress`, and decodes exact arrived `USDT`. | Global **unique sparse index on lowercased `deposits.txHash`** blocks replay claims across all users. Wrong token, sub-min, or `> 24h` transfers route to Admin Exceptions. |

### 4.5 1 Web Administration Dashboard & RBAC Matrix

#### Dashboard Modules

1. **Overview (`/overview`)**: Real-time KPIs (Total Users, Total Orders, Completed, Pending, Failed, Total Deposits, Revenue & Margin in `USDT`), Recharts Sales vs. Deposit graphs, and live wallet/fulfillment activity feeds.
2. **Catalog & Custom Emojis (`/catalog`)**: Nested Category tree, Custom Emoji ID + Unicode fallback previewer, Product editor (`fulfillmentMode`, `referralCommissionEnabled`, API provider config, nickname check toggle), **Dynamic Multi-Step `inputSchema` Builder**, and Package `USDT` pricing/cost/`maxQuantity` table.
3. **Stock Vault (`/stock`)**: Package selector, Single & Bulk Upload modal (newline/CSV parser with pre-upload duplicate detection against `payloadHash`), `AVAILABLE` / `SOLD` / `INVALID` filters, masked secret reveal (permission-gated + audit logged), and linked `orderCode` history.
4. **Order & Exception Console (`/orders`)**: Search/filter by `orderCode`, Telegram user, product, `fulfillmentMode`, assigned Order Bot, and status (including `PROCESSING_API` timeouts, `FAILED_PENDING_REFUND`, `PARTIALLY_REFUNDED`, and `REJECTED_NO_REFUND`); detail drawer showing inputs (respecting 24h purge state), status timeline, force-reassign operator, manual resolve, full/item-level partial ACID Refunds + proportional Referral Clawback (defaulting refunded `stock_items` to `INVALID`), and Finance/Admin `REJECTED_NO_REFUND` with mandatory reason.
5. **User & Wallet CRM (`/users`)**: Search by Telegram ID, username, or referral code; wallet balance (highlighting negative balances if clawed back), referral tree/earnings, order & deposit history, Restrict/Block toggle, and **Authorized Balance Adjustment** modal (Credit/Debit + mandatory note).
6. **Payment & Exception Console (`/payments`)**: Live monitor for `PENDING`, `CONFIRMING`, `VERIFIED_CREDITED`, `EXPIRED`, and `EXCEPTION` deposits (`BELOW_MIN_DEPOSIT`, `EXPIRED_LOOKBACK`, `NON_USDT_ASSET`, `SENDER_MISMATCH`); `txHash` / `providerTxId` BscScan/API metadata; Finance reconciliation tool.
7. **Order Bots & Fulfillment Groups (`/fulfillment-groups`)**:
   - **Order Bots Registry:** Add, test, activate, or rotate multiple `@BotFather` Order Bot tokens dynamically (calls `getMe()`, registers webhook `/webhooks/telegram/order-bot/:botId` with a unique `X-Telegram-Bot-Api-Secret-Token`, and syncs live instances across API & Worker via Redis Pub/Sub without server restarts).
   - **Group Routing:** Register `telegramChatId` / `messageThreadId`, bind each Fulfillment Group to an Order Bot (`orderBotId`), test bot group posting, assign category & product routing rules, and monitor per-group operator SLA metrics.
8. **Staff & Permissions (`/staff`)**: Manage staff accounts, `telegramUserId` group whitelisting, per-operator `operatorAutoRefundCap`, role assignment, and 2FA resets.
9. **Reports & Audit Logs (`/reports`, `/audit-logs`)**: Date-filtered views + CSV exports for Order Reports, Sales & Margin Reports, Deposit Reports, Wallet Transaction Reports, Product Performance Reports, Fulfillment SLA Reports (claim & completion times per group/Order Bot), and `admin_audit_logs`.
10. **System Settings (`/settings`)**: `SUPER_ADMIN`-only control plane for live operational configuration (`system_settings` — maintenance mode, min deposit `USDT`, grace/lookback windows, Binance Pay ID, Bybit UID, BEP-20 address, SLA timers, ticket cap, Support/Ops Telegram group IDs; fully audit-logged while keeping cryptographic and API secrets in `.env`).

#### Granular RBAC Permission Matrix

| Permission Key | `SUPER_ADMIN` | `MANAGER` | `FINANCE` | `OPERATOR` | `SUPPORT` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `dashboard:view` | Yes | Yes | Yes | Yes | Yes |
| `catalog:manage` | Yes | Yes | — | — | — |
| `stock:upload` / `stock:view_secret` | Yes | Yes | — | — | — |
| `orders:view` | Yes | Yes | Yes | Yes | Yes |
| `orders:fulfill_manual` / `orders:force_reassign` | Yes | Yes (All) | — | Claimed Only | — |
| `orders:refund` | Yes | Yes | Yes | Up to Cap | — |
| `users:view` / `users:restrict` | Yes | Yes | — | — | Yes |
| `wallet:adjust_balance` | Yes | — | Yes | — | — |
| `payments:view` / `payments:reconcile` | Yes | — | Yes | — | — |
| `order_bots:manage` / `fulfillment_groups:manage` | Yes | Yes | — | — | — |
| `support:manage` | Yes | Yes | — | — | Yes |
| `reports:view_export` | Yes | Yes | Yes | — | — |
| `staff:manage` & `audit:view` | Yes | — | — | — | — |
| `settings:manage` | Yes | — | — | — | — |

### 4.6 Per-Bot Rate-Limited Notifications & Customer Support

- **Per-Bot Rate-Limited Dispatchers:** BullMQ notification queues apply Telegram rate limits **per bot token (`groupKey: botId`, `< 25 msg/sec`)** so heavy order volume on one Order Bot never delays messages on another Order Bot or on the Main Customer Bot. Customer alerts cover order confirmation, `PROCESSING_API` / `QUEUED_MANUAL` updates, operator claim & `[Request OTP / Info]` prompts, successful delivery, failed/refunded updates, and deposit/referral/admin wallet credits or clawbacks.
- **Customer Support Tickets:**
  - In the Main Customer Bot, `🛟 Customer Support` walks the user through selecting a topic (`Order`, `Deposit`, `Wallet`, `Delivery`, `Failed Tx`, `Other`), optionally attaching one of their last 5 orders/deposits, and submitting a **multi-turn text + photo/document attachment** thread (`telegramFileId` streamed safely via an authenticated Admin media endpoint).
  - Enforces a configurable cap of **3 concurrent open (`OPEN` / `IN_PROGRESS`) tickets per customer** to prevent spam.
  - Centralizes all staff replies inside Web Admin `/support` (delivering responses back to the customer DM via the Main Customer Bot) while firing **one-way Rich Alerts** with direct deep-links into the configured **Telegram Staff Support Group**.

---

## 5. Security, Concurrency & Reliability Safeguards

| Safeguard Area | Concrete Implementation |
| :--- | :--- |
| **Admin Authentication** | Argon2id password hashing, short-lived JWT access tokens + rotating refresh tokens in `httpOnly; Secure; SameSite=Lax` cookies, optional TOTP 2FA, Redis brute-force rate limiting. |
| **Multi-Bot Token & Webhook Security** | Customer Bot & Order Bot tokens encrypted at rest (`AES-256-GCM`); every `/webhooks/telegram/customer` and `/webhooks/telegram/order-bot/:botId` request verified in constant time against its `X-Telegram-Bot-Api-Secret-Token`; public Customer Bot strictly isolated from internal Order Bots. |
| **RBAC & Group Auth** | NestJS `@RequirePermissions(...)` guards + Next.js route/UI gates; fulfillment group callbacks verify `staff_users.telegramUserId` and exclusive `claimedByOperatorTelegramId`. |
| **Financial Integrity** | Single `USDT` ledger (`Decimal128` + `decimal.js`), immutable `wallet_transactions` with `idempotencyKey`, atomic `walletBalance >= totalAmount` purchase check, negative-balance support on referral clawbacks. |
| **Credential & Stock Encryption** | `AES-256-GCM` encryption at rest; masked sensitive inputs in group chats (private DM via assigned Order Bot to claiming operator only); automated 24-hour purge of `orders.customerInputsEncrypted` post-completion/refund. |
| **Duplicate & Replay Prevention** | Unique indexes on `stock_items.payloadHash`, `deposits.txHash`, `deposits.providerTxId`, `deposits.providerOrderId`, `orders.idempotencyKey`, and `wallet_transactions.idempotencyKey`. |
| **Stock Concurrency** | Multi-quantity claims (`1..N`) run inside a single MongoDB ACID transaction alongside the wallet debit; aborts cleanly if available stock `< N`. |
| **Audit Trail & Backups** | Append-only `admin_audit_logs` for all mutations; daily encrypted `mongodump --oplog` snapshots to S3/R2 + restore drill; `pino` structured logs, `/health` checks (MongoDB RS + Redis + Bots), Sentry error tracking, and Ops alerts. |

---

## 6. 20-Day Phased Engineering Plan

### Phase 1 (Days 1–4): Foundation, Auth, RBAC & Catalog Core
- **Day 1:** Initialize `pnpm` + Turborepo monorepo (`apps/api`, `apps/admin`, `packages/shared`); configure `infra/docker-compose.yml` & `infra/docker-compose.prod.yml` (MongoDB 7+ `rs0` Replica Set, Redis 7+, Traefik labels); set up Mongoose `Decimal128`, `AES-256-GCM` utility, and `pino` logging.
- **Day 2:** Implement `staff_users`, Argon2id auth, JWT + rotating `httpOnly` refresh cookies, RBAC permission guard, `telegramUserId` whitelisting, `operatorAutoRefundCap`, `admin_audit_logs`, `system_settings`, and empty-DB `BootstrapService`.
- **Day 3:** Build Next.js 15 Admin shell (first-party `/api/v1/*` proxy, login + optional TOTP, RBAC-gated sidebar, `/staff` management, `/audit-logs` viewer, `/settings` page).
- **Day 4:** Build `catalog` module (`categories`, `products`, `packages`, `customEmojiId` + `fallbackEmoji`, `referralCommissionEnabled`, dynamic `inputSchema` builder) + Admin `/catalog` UI; seed full gaming product taxonomy.
- **Verification Gate 1:** Auth/RBAC unit & e2e tests pass; Admin manages nested categories, custom emojis, dynamic input schemas, `Decimal128` USDT packages, and `/settings`.

### Phase 2 (Days 5–9): 1 Main Customer Bot, Wallet, 1% Referral & Multi-Qty Stock Fulfillment
- **Day 5:** Configure the **Main Customer Bot** (`customer-bot` `BOT_MODE=polling|webhook` + Redis FSM + `<tg-emoji>` HTTP `400` fallback + centralized English copy dictionary); implement `/start` automatic account & `0.0000 USDT` wallet creation, referral attribution, user block/restrict guard, and pure-text HTML catalog browsing.
- **Day 6:** Implement `wallet` immutable ledger + atomic debit/credit + negative-balance clawback support, `/users` CRM & Admin balance adjustment modal, and `referrals` 1% commission + clawback engine.
- **Day 7:** Implement `stock` encrypted vault (single & bulk upload, `payloadHash` duplicate guard, `stockCountCached` sync) and Admin `/stock` UI.
- **Day 8:** Implement `orders` + dynamic multi-step FSM + wallet-first shortfall prompt + `AUTO_STOCK` multi-quantity (`1..maxQuantity`) atomic transaction + full/item-level partial refunds (defaulting refunded items to `INVALID`) + per-bot rate-limited BullMQ notification queue + Bot `My Orders` & `Wallet` history.
- **Day 9:** Concurrency stress tests (parallel users claiming overlapping stock quantities + double-click order prevention) and full Phase 1–2 integration verification.
- **Verification Gate 2:** End-to-end flow passes on Main Customer Bot & Admin Dashboard: Admin uploads stock -> User A refers User B -> User B receives test balance -> User B buys `2x` stock items -> receives decrypted codes immediately -> User A receives exact 1% commission -> Admin partial/full refund marks refunded items `INVALID` and claws back proportional 1%.

### Phase 3 (Days 10–14): Read-Only & On-Chain Top-Up Gateways
- **Day 10:** Implement `deposits` schema (`requestedAmount` optional/informational, `exceptionCode`), Main Customer Bot `[💳 Top Up Wallet]` flow (`>= 1 USDT` min, 2h note grace / 24h lookback), and gateway adapter interface.
- **Day 11:** Implement **Binance Pay (Regular Read-Only SAPI)** 15–20s `/sapi/v1/pay/transactions` note-matching worker (2h grace window) + `[Verify by Order ID + Sender Binance ID]` instant fallback (24h lookback).
- **Day 12:** Implement **Bybit Pay (Regular Master Read-Only V5)** `txID + fromMemberId` lookup via `/v5/asset/deposit/query-internal-record` (24h lookback).
- **Day 13:** Implement **BEP-20 (BSC)** on-chain `TxHash` verification worker (`eth_getTransactionReceipt`, BSC-USD `Transfer` log validation, `>= 15` confirmations, 24h lookback, lowercased `txHash` uniqueness lock).
- **Day 14:** Build Admin Payment & Exception Console (`/payments`) and test replay attacks, wrong-coin transfers, `BELOW_MIN_DEPOSIT`, `EXPIRED_LOOKBACK`, and partial/actual `USDT` crediting.
- **Verification Gate 3:** Verified deposits on Binance, Bybit, and BEP-20 credit exact arrived `USDT` once and only once; hijacked `Order ID`/`txID` or replayed `txHash` attempts are rejected.

### Phase 4 (Days 15–17): Multi-Order-Bot Group Fulfillment, Auto Top-up APIs & Support
- **Day 15:** Implement `order_bots` & `OrderBotRegistryService` (dynamic `grammY` instance cache synced across processes via Redis Pub/Sub, auto-webhook `/webhooks/telegram/order-bot/:botId`, per-bot BullMQ rate limiting), `fulfillment_groups` CRUD & bot-to-group binding (`/fulfillment-groups`), `MANUAL_GROUP` card posting via assigned Order Bot, whitelisted atomic `[Claim Order]` exclusive lock, private DM credential delivery (with `403` deep-link handshake), private cross-bot `[Request OTP / Info]` relay (presets + order-scoped button + SLA pause with 10m reminder / 30m cancel), `[Release]`, Manager force-reassign, 20-min SLA ping, and `[Fail & Refund]` cap logic.
- **Day 16:** Implement `AUTO_API` adapter framework + **PUBG Auto Top-up** & **Free Fire BD** Mock/Sandbox adapters (nickname pre-check blocking explicit `"Player Not Found"` while permitting timeout/5xx confirmation with warning, explicit-reject auto-refund, ambiguous timeout hold/poll + Admin Exception Queue), plus Admin `/orders` drawer (`REJECTED_NO_REFUND` audit note guard) and **24-hour credential auto-purge cron**.
- **Day 17:** Implement `support_tickets` (multi-turn threads + Telegram attachment stream proxy, max 3 open tickets/user) across Main Customer Bot, Next.js `/support`, and one-way Telegram Staff Support Group Rich Alerts.
- **Verification Gate 4:** Multi-bot routing verified across at least 2 distinct Order Bots + 2 separate Fulfillment Groups (`AUTO_API`, `AUTO_STOCK`, `MANUAL_GROUP` with exclusive multi-staff claim lock, cross-bot OTP relay, refund cap, and 24h credential purge) + support tickets.

### Phase 5 (Days 18–20): Reports, Security Hardening & Production Deployment
- **Day 18:** Build all 7 Reports (`/reports`) with MongoDB aggregation pipelines and CSV export + `/overview` KPI & Recharts dashboard.
- **Day 19:** Security & load audit (rate limits, per-bot webhook secret checks, RBAC matrix checks, AES-256-GCM encryption checks, wallet/stock race tests, `mongodump` encrypted backup + restore drill).
- **Day 20:** Production VPS deployment (`infra/docker-compose.prod.yml` attached to pre-installed server Traefik HTTPS + MongoDB `rs0` + Redis + Sentry + Ops alerts), register live Main Customer Bot + live Order Bots + fulfillment groups & custom emojis, and final smoke testing.
- **Verification Gate 5:** Production `/health` green across Admin, API, Worker, MongoDB RS, Redis, Main Customer Bot, and all active Order Bots; full live smoke test passes.

---

## 7. Risk Register & Technical Environment Prerequisites

### 7.1 Technical Risk Register

| Risk | Impact | Likelihood | Mitigation Strategy |
| :--- | :---: | :---: | :--- |
| **MongoDB running standalone instead of Replica Set** | High | Medium | Enforce `rs0` replica set in `infra/docker-compose.yml` and run a fail-fast startup check in NestJS verifying transaction support. |
| **Operator has not started a newly added Order Bot (`403` DM block)** | High | High | Order Bot handles `403` gracefully by showing a one-tap deep-link (`?start=cred_<orderId>`) verifying `from.id === claimedByOperatorTelegramId` before delivering sensitive credentials. |
| **Multiple group staff claiming the same manual order** | High | High | Atomic MongoDB compare-and-set on `claimedByOperatorTelegramId: null` + immediate group card edit + strict `callbackQuery.from.id` check on every post-claim button. |
| **Concurrent stock overselling or referral refund farming** | High | High | Single ACID transaction for wallet debit + `N` stock claims; post-completion referral clawbacks permitted to drive abuser balance negative. |
| **Payment screenshot hijacking on read-only gateways** | High | Medium | Require `Order ID + Sender Binance ID` (Binance fallback) or `txID + Sender Bybit UID` (Bybit), enforce active deposit time windows, and enforce unique indexes on all transaction IDs/hashes. |
| **Ambiguous `AUTO_API` network timeouts** | High | Medium | Never auto-refund on HTTP timeouts; hold in `PROCESSING_API`, poll upstream status using `orderCode` idempotency, and escalate to Admin Exception Queue. |
| **Telegram Bot API rate limits (`429`)** | Medium | Medium | Route all outbound DMs and group updates through per-bot throttled BullMQ queues (`< 25 msg/sec` per bot token) honoring `Retry-After`. |
| **BSC RPC node throttling or downtime** | Medium | Medium | Configure primary + fallback BSC JSON-RPC endpoints in worker config with exponential backoff. |

### 7.2 Required Environment Credentials & Assets Before Build

1. **Top-up API Specs & Keys:** Vendor API documentation, sandbox/live credentials, and IP-whitelist details for **PUBG Auto Top-up** and **Free Fire BD**.
2. **Read-Only Exchange & Wallet Config:**
   - **Binance:** Account Binance Pay ID + **Read-Only API Key & Secret** (`Enable Reading` permission only, server IP whitelisted).
   - **Bybit:** Master Account UID + **Master Read-Only API Key & Secret** (`Assets` read permission, server IP whitelisted).
   - **BEP-20:** Receiving BSC wallet address (`0x...`) + primary/backup BSC RPC URLs.
3. **Telegram Assets:**
   - **1 Main Customer Bot Token** (staging & production) from `@BotFather`.
   - **Initial Order Bot Token(s)** from `@BotFather` for the fulfillment groups (additional Order Bots can be added dynamically anytime from the Admin Dashboard).
   - Custom Emoji Pack IDs (plus Fragment/Telegram bot upgrade if native `<tg-emoji>` rendering is desired).
   - Target Telegram Fulfillment Group chat IDs, Staff Support Group chat ID, Ops Alert channel ID, and staff Telegram `userId`s.
4. **Hosting & DNS:**
   - Linux VPS (minimum 4 vCPU / 8 GB RAM / 80 GB NVMe SSD, Docker installed).
   - Domain DNS A-records pointing to VPS (e.g., `admin.example.com` and `api.example.com`) + S3/R2 bucket credentials for encrypted MongoDB backups.
