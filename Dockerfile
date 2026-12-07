# Cabine in Docker: wardrobe, recognition and outfit suggestions (CPU).
# Product shots and try-on (FLUX.2 klein) need a GPU and Python; install them natively (see README).
#   docker compose up -d        then open http://localhost:3187
FROM node:26-slim

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3187 \
    ML_DEVICE=cpu \
    FLATTEN=off

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY server.js ./
COPY lib ./lib
COPY public ./public

# data/: your closet and photos. models/: recognition models (~3.5 GB, downloaded on first start)
VOLUME ["/app/data", "/app/models"]
EXPOSE 3187
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD node -e "fetch('http://127.0.0.1:3187/api/status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
