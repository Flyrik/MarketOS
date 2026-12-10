FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY src/ src/
EXPOSE 4002
# --require … register : OpenTelemetry démarre AVANT le code et trace tout seul HTTP, fetch et Postgres
# (mis ici et pas dans NODE_OPTIONS pour que le healthcheck, lancé avec node -e, ne soit pas tracé)
CMD ["node", "--require", "@opentelemetry/auto-instrumentations-node/register", "src/server.js"]