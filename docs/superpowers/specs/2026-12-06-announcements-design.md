# Announcements Broadcast Design

## Goal
Add an **Announcements** section to the Admin Dashboard (`/announcements`) so `SUPER_ADMIN` and `MANAGER` staff can broadcast promotional offers and important notices to Telegram customers via the main Customer Bot, with optional banner image, inline CTA button, audience filtering, test-preview send, live delivery progress, and mid-flight cancellation.

## Approaches Considered
1. **Dedicated `AnnouncementsWorker` on BullMQ queue `announcements` (Selected):**
   - Each broadcast enqueues 1 campaign job (`announcement-dispatch`) on its own BullMQ queue inside `dsdukan-worker`.
   - The worker streams matching users from MongoDB in batches (`100` per batch), paces sends safely (~18 msg/sec), respects Telegram `429 Retry-After`, skips `403` blocked / `400` deactivated chats, updates live `sentCount`/`blockedCount`/`failedCount` in MongoDB, and stops cleanly when `status === CANCELLED`.
   - Keeps real-time order delivery and deposit notifications on `tg-notify-customer` completely unblocked.
2. **Reuse `tg-notify-customer` directly (Rejected):**
   - Enqueuing thousands of broadcast jobs onto the transactional notification queue would delay order deliveries and deposit alerts and make cancellation/progress counting fragile.

## Design Summary
- **RBAC:** New `Permission.ANNOUNCEMENTS_MANAGE` (`announcements:manage`) granted to `SUPER_ADMIN` and `MANAGER`.
- **Schema (`announcements` collection):** `title`, `messageHtml`, `bannerImageUrl`, `audience` (`ALL_ACTIVE` | `ACTIVE_LAST_30D` | `HAS_BALANCE` | `CUSTOM_TELEGRAM_IDS`), `customTelegramIds`, `buttonType` (`NONE` | `STORE` | `PRODUCT` | `URL`), `buttonText`, `buttonProductId`, `buttonUrl`, `status` (`QUEUED` | `SENDING` | `COMPLETED` | `CANCELLED` | `FAILED`), `totalRecipients`, `sentCount`, `blockedCount`, `failedCount`, `lastError`, `createdByStaffId`, `startedAt`, `completedAt`, `cancelledAt`.
- **Telegram Delivery:** Uses `sendPhoto` (HTML caption, <= 1024 chars) when `bannerImageUrl` is set, or `sendMessage` (HTML, <= 4096 chars) otherwise, with optional inline button (`cat:root`, `prod:<id>`, or external `https://` URL). `customer-bot.handlers.ts` `renderScreen` also falls back to `sendMessage` when editing a photo message returns `there is no text in the message to edit`.
- **API (`/api/v1/announcements`):**
  - `GET /api/v1/announcements` — paginated broadcast history
  - `POST /api/v1/announcements/estimate` — live recipient count preview
  - `POST /api/v1/announcements/test` — immediate preview send to a single Telegram ID
  - `POST /api/v1/announcements` — create + enqueue broadcast + audit log
  - `POST /api/v1/announcements/:id/cancel` — cancel `QUEUED` or `SENDING` broadcast + audit log
- **Admin UI (`/announcements`):** Compose form + live Telegram preview card + recipient count estimator + Send Test to TG ID + Broadcast History table with auto-refresh while active broadcasts are running and a Cancel button.
