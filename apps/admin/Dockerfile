# syntax=docker/dockerfile:1.7

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
# Must be pnpm_config_store_dir: PNPM_STORE_DIR is ignored by pnpm, and storeDir in
# pnpm-workspace.yaml would otherwise bypass the /pnpm/store cache mount.
ENV pnpm_config_store_dir="/pnpm/store"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

FROM base AS deps
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json turbo.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/admin/package.json apps/admin/tsconfig.json apps/admin/next.config.ts apps/admin/postcss.config.mjs apps/admin/tailwind.config.ts ./apps/admin/

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prefer-offline --filter @dsdukan/shared... --filter @dsdukan/admin...

FROM deps AS shared-builder
COPY packages/shared/src ./packages/shared/src
RUN pnpm --filter @dsdukan/shared build

FROM shared-builder AS builder
COPY apps/admin/src ./apps/admin/src

ENV NEXT_TELEMETRY_DISABLED=1
RUN --mount=type=cache,id=nextjs,target=/app/apps/admin/.next/cache \
    pnpm --filter @dsdukan/admin build

FROM node:22-alpine AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
WORKDIR /app

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs

COPY --from=builder /app/apps/admin/.next/standalone ./
COPY --from=builder /app/apps/admin/.next/static ./apps/admin/.next/static
RUN mkdir -p /app/apps/admin/.next/cache && chown nextjs:nodejs /app/apps/admin/.next/cache

USER nextjs
EXPOSE 3000

CMD ["node", "apps/admin/server.js"]
