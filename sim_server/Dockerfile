# Multi-stage Dockerfile bundling web_sim (Three.js + Rapier3D) + sim_server (Auth, Admin & 3v3 Multiplayer)
# Build context: repository root (.)

FROM node:20-alpine AS web-builder
WORKDIR /src/web_sim

COPY web_sim/package.json web_sim/package-lock.json ./
RUN npm ci

COPY web_sim/tsconfig.json web_sim/vite.config.ts web_sim/vitest.config.ts web_sim/index.html ./
COPY web_sim/src ./src
COPY web_sim/tests ./tests

ARG VITE_NT4_URL=/nt/frc-web-sim
ARG VITE_DEFAULT_SESSION_MODE=solo
ARG VITE_SOURCEMAP=false
ENV VITE_NT4_URL=${VITE_NT4_URL}
ENV VITE_DEFAULT_SESSION_MODE=${VITE_DEFAULT_SESSION_MODE}
ENV VITE_SOURCEMAP=${VITE_SOURCEMAP}

RUN npm run typecheck && npm run test && npm run build

FROM node:20-alpine AS server-builder
WORKDIR /src/sim_server

COPY sim_server/package.json sim_server/package-lock.json ./
RUN npm ci

COPY sim_server/tsconfig.json sim_server/vitest.config.ts ./
COPY sim_server/src ./src
COPY sim_server/tests ./tests

RUN npm run typecheck && npm run test && npm run build && npm prune --omit=dev

FROM node:20-alpine AS runtime
WORKDIR /app

RUN mkdir -p /app/data && chown -R node:node /app

COPY --from=server-builder --chown=node:node /src/sim_server/package.json ./package.json
COPY --from=server-builder --chown=node:node /src/sim_server/node_modules ./node_modules
COPY --from=server-builder --chown=node:node /src/sim_server/dist ./dist
COPY --from=web-builder --chown=node:node /src/web_sim/dist ./public

ENV NODE_ENV=production
ENV SIM_SERVER_HOST=0.0.0.0
ENV SIM_SERVER_PORT=8080
ENV STATIC_DIR=/app/public
ENV SIM_DATA_DIR=/app/data
ENV AUTH_ENABLED=true
ENV DEFAULT_SESSION_MODE=solo

USER node
EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

CMD ["node", "dist/index.js"]
