# syntax=docker/dockerfile:1.7

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
# Must be pnpm_config_store_dir: PNPM_STORE_DIR is ignored by pnpm, and storeDir in
# pnpm-workspace.yaml would otherwise bypass the /pnpm/store cache mount.
ENV pnpm_config_store_dir="/pnpm/store"
ENV MONGOMS_DISABLE_POSTINSTALL=1
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

FROM base AS deps
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json turbo.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/api/package.json apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/nest-cli.json ./apps/api/

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prefer-offline --filter @dsdukan/shared... --filter @dsdukan/api...

# Production-only node_modules — cached across ALL src/ changes unless package.json or pnpm-lock.yaml changes
FROM base AS prod-deps
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --prod --frozen-lockfile --prefer-offline --filter @dsdukan/shared... --filter @dsdukan/api...

FROM deps AS shared-builder
COPY packages/shared/src ./packages/shared/src
RUN pnpm --filter @dsdukan/shared build

FROM shared-builder AS api-builder
COPY apps/api/src ./apps/api/src
RUN pnpm --filter @dsdukan/api build

FROM node:22-alpine AS runner
ENV NODE_ENV=production
WORKDIR /app/apps/api

COPY --from=prod-deps /app/node_modules /app/node_modules
COPY --from=prod-deps /app/packages/shared/package.json /app/packages/shared/package.json
COPY --from=prod-deps /app/packages/shared/node_modules /app/packages/shared/node_modules
COPY --from=prod-deps /app/apps/api/package.json /app/apps/api/package.json
COPY --from=prod-deps /app/apps/api/node_modules /app/apps/api/node_modules
COPY --from=shared-builder /app/packages/shared/dist /app/packages/shared/dist
COPY --from=api-builder /app/apps/api/dist /app/apps/api/dist

USER node
EXPOSE 4000

CMD ["node", "dist/main.js"]
