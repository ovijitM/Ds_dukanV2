# syntax=docker/dockerfile:1.7

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PNPM_STORE_DIR="/pnpm/store"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

FROM base AS deps
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json turbo.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/api/package.json apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/nest-cli.json ./apps/api/

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @dsdukan/shared... --filter @dsdukan/api...

FROM deps AS shared-builder
COPY packages/shared/src ./packages/shared/src
RUN pnpm --filter @dsdukan/shared build

# Cached whenever only apps/api/src changes — skips full prod node_modules copy on code-only deploys
FROM shared-builder AS prod-deps
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @dsdukan/api deploy --prod --legacy /prod/api

FROM shared-builder AS api-builder
COPY apps/api/src ./apps/api/src
RUN pnpm --filter @dsdukan/api build

FROM node:22-alpine AS runner
ENV NODE_ENV=production
WORKDIR /app/apps/api

COPY --from=prod-deps --chown=node:node /prod/api ./
COPY --from=api-builder --chown=node:node /app/apps/api/dist ./dist

USER node
EXPOSE 4000

CMD ["node", "dist/main.js"]
