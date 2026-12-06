# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

FROM base AS builder
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json turbo.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/api/package.json apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/nest-cli.json ./apps/api/

RUN pnpm install --frozen-lockfile --filter @dsdukan/shared... --filter @dsdukan/api...

COPY packages/shared/src ./packages/shared/src
COPY apps/api/src ./apps/api/src

RUN pnpm --filter @dsdukan/shared build && pnpm --filter @dsdukan/api build
RUN pnpm --filter @dsdukan/api deploy --prod --legacy /prod/api

FROM node:22-alpine AS runner
ENV NODE_ENV=production
WORKDIR /app/apps/api

COPY --from=builder --chown=node:node /prod/api ./
COPY --from=builder --chown=node:node /app/apps/api/dist ./dist

USER node
EXPOSE 4000

CMD ["node", "dist/main.js"]
