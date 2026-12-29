FROM node:24-slim AS build
WORKDIR /src
ENV NEXT_TELEMETRY_DISABLED=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN npm install --global pnpm@12.9.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/web/package.json apps/web/
COPY packages/cli/package.json packages/cli/
COPY packages/core/package.json packages/core/
COPY packages/database/package.json packages/database/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM node:24-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 \
    HOME=/home/node DATA_DIR=/data BACKUP_DIR=/data/backups MIGRATIONS_DIR=/app/migrations
COPY --from=build /src/apps/web/.next/standalone /app
COPY --from=build /src/packages/database/migrations /app/migrations
COPY LICENSE /app/LICENSE
COPY --chmod=0755 scripts/as-node.sh /usr/local/bin/as-node
RUN printf '#!/bin/sh\nexec as-node node /app/planner/planner.mjs "$@"\n' > /usr/local/bin/planner \
    && chmod +x /usr/local/bin/planner \
    && mkdir /data
WORKDIR /app/apps/web
EXPOSE 3000
HEALTHCHECK --interval=30s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["as-node"]
CMD ["node", "server.js"]
