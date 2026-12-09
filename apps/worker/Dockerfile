FROM node:20-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN apk add --no-cache libc6-compat && corepack enable

FROM base AS builder
WORKDIR /app

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/db/package.json ./packages/db/
COPY packages/infra/package.json ./packages/infra/
COPY apps/worker/package.json ./apps/worker/

RUN pnpm install --frozen-lockfile --filter @clauseguard/worker...

COPY packages ./packages
COPY apps/worker ./apps/worker

ENV NODE_ENV=production
RUN pnpm --filter @clauseguard/worker... build

FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV WORKER_PORT=4000

RUN addgroup --system --gid 1001 clauseguard \
 && adduser --system --uid 1001 worker

COPY --from=builder --chown=worker:clauseguard /app/package.json ./package.json
COPY --from=builder --chown=worker:clauseguard /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=builder --chown=worker:clauseguard /app/tsconfig.base.json ./tsconfig.base.json
COPY --from=builder --chown=worker:clauseguard /app/node_modules ./node_modules
COPY --from=builder --chown=worker:clauseguard /app/packages ./packages
COPY --from=builder --chown=worker:clauseguard /app/apps/worker ./apps/worker

WORKDIR /app/apps/worker
RUN test -f src/index.ts && test -x ./node_modules/.bin/tsx

USER worker
EXPOSE 4000

CMD ["./node_modules/.bin/tsx", "src/index.ts"]
