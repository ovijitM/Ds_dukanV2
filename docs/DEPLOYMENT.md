# Production Deployment & Operations Runbook

This runbook deploys the **1 Web Admin Dashboard (`apps/admin`) + 1 Main Customer Bot + Multiple Group Order Bots (`apps/api` + `worker`) + Redis 7** stack onto a Linux VPS behind an existing **Traefik** reverse proxy, using your configured MongoDB Atlas / external MongoDB replica set (`MONGODB_URI`).

## 1. VPS Prerequisites

- Ubuntu 24.04 / Debian 12 VPS (minimum 4 vCPU, 8 GB RAM, 80 GB NVMe SSD)
- Docker Engine `>= 26` and Docker Compose plugin (`docker compose`)
- Host Traefik running on external Docker network `traefik-public` (`TRAEFIK_NETWORK`) with `websecure` entrypoint and Let's Encrypt cert resolver (`letsencrypt`)
- DNS `A` record pointing to the VPS IP (`187.127.133.161`):
  - `ADMIN_DOMAIN=dukan2.dsdukan.cloud`
  - `API_DOMAIN=dukan2.dsdukan.cloud` (single-domain Traefik routing: `/api/v1/*` and `/webhooks/*` route at priority `100` to `api:4000`, while `/` routes at priority `10` to `admin:3000`)

Verify the Traefik network exists before starting:

```bash
docker network ls | grep traefik
```

## 2. Environment Configuration (`.env`)

Copy `.env.example` to `.env` on the VPS and generate strong secrets:

```bash
cp .env.example .env
chmod 600 .env
```

Generate cryptographic keys:

```bash
# 32-byte hex AES-256-GCM key for DATA_ENCRYPTION_KEY
openssl rand -hex 32

# JWT access & refresh secrets
openssl rand -hex 32
openssl rand -hex 32

# Customer Bot webhook secret (X-Telegram-Bot-Api-Secret-Token)
openssl rand -hex 24

# Backup encryption passphrase
openssl rand -base64 32
```

Required production values in `.env`:
- `NODE_ENV=production`
- `COOKIE_SECURE=true`
- `BOT_MODE=webhook`
- `ADMIN_DOMAIN=dukan2.dsdukan.cloud` and `API_DOMAIN=dukan2.dsdukan.cloud`
- `API_PUBLIC_URL=https://dukan2.dsdukan.cloud` and `ADMIN_PUBLIC_URL=https://dukan2.dsdukan.cloud`
- `CUSTOMER_BOT_TOKEN=<@BotFather token>`, `CUSTOMER_BOT_WEBHOOK_URL=https://dukan2.dsdukan.cloud/webhooks/telegram/customer`, and `CUSTOMER_BOT_WEBHOOK_SECRET=<generated>`
- `BINANCE_READONLY_API_KEY`, `BINANCE_READONLY_API_SECRET`, `BYBIT_READONLY_API_KEY`, `BYBIT_READONLY_API_SECRET` (Read-Only permissions, VPS static IP whitelisted)
- `BSC_RPC_URL_PRIMARY` (+ `BSC_RPC_URL_FALLBACK`)
- Optional `SENTRY_DSN` for scrubbed error tracking

## 3. Launch Production Stack

Every push to `main` (except docs-only changes) runs `.github/workflows/images.yml`: it runs lint, typecheck and all tests, and stops there if anything fails. It then builds the images, publishes them to GHCR, then connects to the VPS over SSH and runs `infra/scripts/deploy.sh`. The VPS never builds. The run fails if a container does not become healthy.

The workflow needs three GitHub secrets: `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS` and `DEPLOY_TARGET` (`user@host`). The matching public key in the VPS `~/.ssh/authorized_keys` must be restricted to the deploy command:

```
restrict,command="cd /root/Ds_dukanV2 && git pull --ff-only && exec ./infra/scripts/deploy.sh" ssh-ed25519 <public-key> github-actions-deploy
```

To deploy by hand:

```bash
git pull --ff-only && ./infra/scripts/deploy.sh
```

New GHCR packages may start private. Either make `ds_dukanv2-api` and `ds_dukanv2-admin` public in their GitHub package settings, or run `docker login ghcr.io` on the VPS once with a token that has `read:packages`.

To roll back, deploy an earlier commit's images using its full SHA:

```bash
export IMAGE_TAG=<full-commit-sha>
docker compose pull && docker compose up -d
unset IMAGE_TAG
```

The next push to `main` deploys `latest` again, so revert the bad commit before pushing.

All services (`redis`, `api`, `worker`, `admin`) should report `Up (healthy)` / `Up`. Zero database or application ports are exposed publicly—all ingress terminates TLS at Traefik.

## 4. Bootstrap `SUPER_ADMIN`, Catalog & Bots

1. Seed the initial `SUPER_ADMIN` account and default gaming taxonomy via the bootstrap script or API container:

```bash
docker compose exec api node dist/modules/staff/seed-super-admin.js
```

2. Sign in to `https://<ADMIN_DOMAIN>/login`, enable TOTP 2FA on `SUPER_ADMIN`, and configure:
   - **System Settings (`/settings`):** `binancePayId`, `bybitUid`, `bep20ReceivingAddress`, `opsAlertChatId`, `staffSupportGroupChatId`, and SLA timers.
   - **Order Bots & Fulfillment Groups (`/fulfillment-groups`):** Register each `@BotFather` Order Bot token (auto-validates via `getMe()` and registers `/webhooks/telegram/order-bot/:botId`), bind each Telegram fulfillment group, and map categories/products.
   - **Staff (`/staff`):** Register `telegramUserId` and `operatorAutoRefundCap` for each operator.

## 5. Automated Encrypted Backups & Restore Drill

Configure a daily cron job (`02:30 UTC`) on the VPS host:

```cron
30 2 * * * set -a && . /opt/dsdukanpro/.env && set +a && /opt/dsdukanpro/infra/scripts/backup-mongo.sh --backup-dir /opt/dsdukanpro/backups >> /var/log/dsdukan-backup.log 2>&1
```

Each backup executes `mongodump --oplog --archive --gzip` piped directly into `openssl enc -aes-256-cbc -salt -pbkdf2 -iter 100000` (passing `BACKUP_ENCRYPTION_KEY` via environment variable, never CLI args), generates a `.sha256` checksum manifest, optionally uploads to `BACKUP_S3_BUCKET` (S3/R2), and prunes local archives older than `BACKUP_RETENTION_DAYS`.

### Restore Drill Verification

Restoring refuses to touch MongoDB unless `--confirm-restore` is passed and `.sha256` integrity matches:

```bash
set -a && . ./.env && set +a
./infra/scripts/restore-mongo.sh --file ./backups/mongo-oplog-YYYYMMDDTHHMMSSZ.archive.gz.enc --confirm-restore
```

## 6. Post-Launch Gate 5 Smoke Checklist

Run against the live API domain:

```bash
curl -fsS "https://${API_DOMAIN}/api/v1/health" | jq .
```

Verify response shows:
- `status: "ok"`
- `mongoReplicaSet: "rs0"`
- `redis: "ok"`
- `customerBot: { configured: true, initialized: true }`
- `orderBots.active >= 1` and `orderBots.webhookError === 0`
- `worker.status: "ok"` with recent `lastSeenAt`
