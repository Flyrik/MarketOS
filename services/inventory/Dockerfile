FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY src ./src
COPY test ./test
USER node

EXPOSE 4001
# OpenTelemetry démarre AVANT le code et trace tout seul (mis ici et pas dans NODE_OPTIONS : le healthcheck node -e n'est pas tracé)
# --experimental-loader : service en ESM (import), sans ce hook les modules intégrés (http) ne seraient pas tracés
CMD ["node", "--experimental-loader=@opentelemetry/instrumentation/hook.mjs", "--import", "@opentelemetry/auto-instrumentations-node/register", "src/server.js"]
