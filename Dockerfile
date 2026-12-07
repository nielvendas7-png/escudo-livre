FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY shared ./shared
COPY scripts ./scripts
COPY app ./app

RUN node scripts/update-blocklists.js || true
RUN node scripts/sync-shared.js || true

ENV PORT=3845
ENV HOST=0.0.0.0
ENV DATA_DIR=/app/app/data
EXPOSE 3845

CMD ["node", "app/server.js"]
