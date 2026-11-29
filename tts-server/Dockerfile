FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev 2>/dev/null || echo "No package.json, skipping npm install"
COPY . .
RUN mkdir -p /app/logs
EXPOSE 4006
CMD ["node", "server.js"]
