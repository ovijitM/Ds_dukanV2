# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

FROM base AS builder
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json turbo.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/admin/package.json apps/admin/tsconfig.json apps/admin/next.config.ts apps/admin/postcss.config.mjs apps/admin/tailwind.config.ts ./apps/admin/

RUN pnpm install --frozen-lockfile --filter @dsdukan/shared... --filter @dsdukan/admin...

COPY packages/shared/src ./packages/shared/src
COPY apps/admin/src ./apps/admin/src

ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @dsdukan/shared build && pnpm --filter @dsdukan/admin build

FROM node:22-alpine AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
WORKDIR /app

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/apps/admin/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/admin/.next/static ./apps/admin/.next/static

USER nextjs
EXPOSE 3000

CMD ["node", "apps/admin/server.js"]
