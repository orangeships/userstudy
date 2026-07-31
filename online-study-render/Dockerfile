FROM mcr.microsoft.com/playwright:v1.59.1-noble

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html tsconfig.json tsconfig.node.json vite.config.ts qrcode.png ./
COPY src ./src
COPY server ./server

RUN npm run build

ENV NODE_ENV=production \
    PORT=10000 \
    DATA_DIR=/var/data \
    PLAYWRIGHT_CHANNEL=bundled

RUN mkdir -p /var/data

EXPOSE 10000

CMD ["npm", "start"]
