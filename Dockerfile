# syntax=docker/dockerfile:1.7
# Builds both images: --target api (API + worker) and --target admin.

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
# Must be pnpm_config_store_dir: PNPM_STORE_DIR is ignored by pnpm, and storeDir in
# pnpm-workspace.yaml would otherwise bypass the /pnpm/store cache mount.
ENV pnpm_config_store_dir="/pnpm/store"
ENV MONGOMS_DISABLE_POSTINSTALL=1
ENV NEXT_TELEMETRY_DISABLED=1
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

# The only install. Copy just the package manifests here so it is
# rerun only when dependencies change.
# --trust-lockfile skips re-checking every lockfile entry against npm (~285 MB of
# metadata per install). Local installs still run that check.
FROM base AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/admin/package.json ./apps/admin/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prefer-offline --trust-lockfile

FROM deps AS shared-builder
COPY tsconfig.base.json ./
COPY packages/shared/tsconfig.json ./packages/shared/
COPY packages/shared/src ./packages/shared/src
RUN pnpm --filter @dsdukan/shared build

# Runs straight from the build stage (devDependencies included) so
# node_modules is not copied a second time.
FROM shared-builder AS api
COPY apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/nest-cli.json ./apps/api/
COPY apps/api/src ./apps/api/src
RUN pnpm --filter @dsdukan/api build
ENV NODE_ENV=production
WORKDIR /app/apps/api
USER node
EXPOSE 4000
CMD ["node", "dist/main.js"]

FROM shared-builder AS admin-builder
COPY apps/admin/tsconfig.json apps/admin/next.config.ts apps/admin/postcss.config.mjs apps/admin/tailwind.config.ts ./apps/admin/
COPY apps/admin/src ./apps/admin/src
RUN --mount=type=cache,id=nextjs,target=/app/apps/admin/.next/cache \
    pnpm --filter @dsdukan/admin build

FROM node:22-alpine AS admin
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
WORKDIR /app
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=admin-builder /app/apps/admin/.next/standalone ./
COPY --from=admin-builder /app/apps/admin/.next/static ./apps/admin/.next/static
RUN mkdir -p /app/apps/admin/.next/cache && chown nextjs:nodejs /app/apps/admin/.next/cache
USER nextjs
EXPOSE 3000
CMD ["node", "apps/admin/server.js"]
