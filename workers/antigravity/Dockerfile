FROM oven/bun:1.4.5 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production --ignore-scripts

FROM node:26.15.1-slim
# Install the official unmodified Antigravity CLI (requires glibc, not Alpine/musl).
# Google sign-in stays inside this container's persistent /home/node/.gemini volume;
# Doop's web server never touches or parses Google OAuth tokens.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && curl -fsSL https://antigravity.google/cli/install.sh | bash -s -- --dir /usr/local/bin \
    && chmod 755 /usr/local/bin/agy \
    && mkdir -p /home/node/.gemini \
    && chown node:node /home/node/.gemini
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY shared/geminiCloud.ts shared/antigravityCloud.ts ./shared/
COPY server/models/geminiCloudRuns.ts server/models/antigravityCloudWorker.ts server/models/antigravityCloudWorkerMain.ts ./server/models/
USER node
ENV PORT=4402
EXPOSE 4402
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/models/antigravityCloudWorkerMain.ts"]
