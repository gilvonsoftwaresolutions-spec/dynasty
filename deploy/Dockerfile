# Images for staging and production. Build from the project root with deploy/build.sh.
# Targets: backend (API, worker and database migrations), restaurant, admin.
FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN npm install --global pnpm@10.34.9

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile

FROM build AS backend-build
RUN pnpm build:libs && pnpm --filter @dm/api --filter @dm/worker build \
  && find . -name node_modules -type d -prune -exec rm -rf {} + \
  && pnpm install --frozen-lockfile --prod \
       --filter dynasty-metro --filter "@dm/api..." --filter "@dm/worker..."

FROM node:24-bookworm-slim AS backend
ENV NODE_ENV=production
WORKDIR /app
COPY --from=backend-build /app /app
# The uploaded files volume takes its owner from this folder.
RUN mkdir -p /var/lib/dynasty/files && chown node:node /var/lib/dynasty/files
USER node
CMD ["node", "apps/api/dist/main.js"]

FROM build AS restaurant-build
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL NEXT_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter restaurant_portal build

FROM build AS admin-build
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL NEXT_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter admin_dashboard build

FROM node:24-bookworm-slim AS restaurant
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=restaurant-build /app/apps/restaurant_portal/.next/standalone ./
COPY --from=restaurant-build /app/apps/restaurant_portal/.next/static ./apps/restaurant_portal/.next/static
USER node
CMD ["node", "apps/restaurant_portal/server.js"]

FROM node:24-bookworm-slim AS admin
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=admin-build /app/apps/admin_dashboard/.next/standalone ./
COPY --from=admin-build /app/apps/admin_dashboard/.next/static ./apps/admin_dashboard/.next/static
USER node
CMD ["node", "apps/admin_dashboard/server.js"]
