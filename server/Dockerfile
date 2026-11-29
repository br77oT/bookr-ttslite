FROM node:22-slim
WORKDIR /app
# better-sqlite3 compiles from source; node:22-slim has no toolchain.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
RUN mkdir -p /app/logs
EXPOSE 4005
CMD ["node", "server.js"]
