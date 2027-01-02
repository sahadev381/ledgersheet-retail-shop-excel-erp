# LedgerSheet ERP — production image (Vite build + Express/node:sqlite API)
FROM node:24-bookworm-slim

WORKDIR /app

# Install dependencies (devDependencies are needed for `vite build` and `tsx` runtime)
COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps --no-audit --no-fund || npm install --legacy-peer-deps --no-audit --no-fund

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/app/data

EXPOSE 3000
VOLUME ["/app/data"]

CMD ["npm", "start"]
