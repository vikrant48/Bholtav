# syntax=docker/dockerfile:1.7
#
# One image for every server app: api, realtime, worker, web and admin (and the database tools).
# docker compose starts each service from it with its own command (infra/prod/docker-compose.yml).
# The build context is the repository root; .dockerignore keeps tests, docs and local files out.
#
# NEXT_PUBLIC_* values are built into the website and the admin panel, so they are build
# arguments here (all public, none secret). API_URL is read when Next.js builds its /v1 rewrite.

ARG NODE_IMAGE=node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214

FROM ${NODE_IMAGE} AS build
ENV HUSKY=0 \
    CI=1 \
    TURBO_TELEMETRY_DISABLED=1 \
    NEXT_TELEMETRY_DISABLED=1 \
    PNPM_HOME=/pnpm
# Node 26 no longer bundles corepack; the version matches package.json "packageManager".
RUN npm install --global --ignore-scripts pnpm@12.30.1 && pnpm config set store-dir /pnpm/store
WORKDIR /app
COPY . .

# Only the server apps and the packages they use: the mobile app is built with EAS instead.
RUN --mount=type=cache,id=bholtav-pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile \
      --filter "@bholtav/api..." \
      --filter "@bholtav/realtime..." \
      --filter "@bholtav/worker..." \
      --filter "@bholtav/web..." \
      --filter "@bholtav/admin..."

# Shared packages + api, realtime and worker, in dependency order.
RUN pnpm --recursive \
      --filter "@bholtav/api..." \
      --filter "@bholtav/realtime..." \
      --filter "@bholtav/worker..." \
      --filter "@bholtav/web^..." \
      --filter "@bholtav/admin^..." \
      run build

ARG API_URL=http://api:4000
ARG SITE_URL
ARG ADMIN_URL
ARG NEXT_PUBLIC_REALTIME_URL
ARG NEXT_PUBLIC_PHONE_SIGN_IN=true
ARG NEXT_PUBLIC_GOOGLE_CLIENT_ID=
ARG NEXT_PUBLIC_APPLE_SERVICE_ID=
ARG NEXT_PUBLIC_APPLE_REDIRECT_URI=
ARG NEXT_PUBLIC_MAP_STYLE_URL=

# The website and the admin panel each have their own NEXT_PUBLIC_SITE_URL.
RUN test -n "$SITE_URL" && test -n "$ADMIN_URL" \
  && API_URL="$API_URL" \
     NEXT_PUBLIC_SITE_URL="$SITE_URL" \
     NEXT_PUBLIC_REALTIME_URL="${NEXT_PUBLIC_REALTIME_URL:-$SITE_URL}" \
     NEXT_PUBLIC_PHONE_SIGN_IN="$NEXT_PUBLIC_PHONE_SIGN_IN" \
     NEXT_PUBLIC_GOOGLE_CLIENT_ID="$NEXT_PUBLIC_GOOGLE_CLIENT_ID" \
     NEXT_PUBLIC_APPLE_SERVICE_ID="$NEXT_PUBLIC_APPLE_SERVICE_ID" \
     NEXT_PUBLIC_APPLE_REDIRECT_URI="$NEXT_PUBLIC_APPLE_REDIRECT_URI" \
     NEXT_PUBLIC_MAP_STYLE_URL="$NEXT_PUBLIC_MAP_STYLE_URL" \
     pnpm --filter @bholtav/web run build \
  && API_URL="$API_URL" \
     NEXT_PUBLIC_SITE_URL="$ADMIN_URL" \
     pnpm --filter @bholtav/admin run build \
  && rm -rf apps/web/.next/cache apps/admin/.next/cache

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /app /app
USER node
# Each service sets its own working directory and command in docker-compose.yml.
CMD ["node", "--version"]
