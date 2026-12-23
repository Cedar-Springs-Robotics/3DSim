# Multi-stage Dockerfile for FRC MAXSwerve Web Simulator (web_sim)
FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY tsconfig.json vite.config.ts vitest.config.ts index.html ./
COPY src ./src
COPY tests ./tests

ARG VITE_NT4_URL=ws://127.0.0.1:5810/nt/frc-web-sim
ENV VITE_NT4_URL=${VITE_NT4_URL}

RUN npm run typecheck && npm run test && npm run build

FROM nginx:1.27-alpine AS runtime

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
