FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY src/ src/
EXPOSE 4003
# OpenTelemetry démarre AVANT le code et trace tout seul (mis ici et pas dans NODE_OPTIONS : le healthcheck node -e n'est pas tracé)
CMD ["node", "--require", "@opentelemetry/auto-instrumentations-node/register", "src/server.js"]