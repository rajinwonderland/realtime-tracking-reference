FROM node:22-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install

COPY tsconfig.json ./
COPY src ./src
COPY db ./db
COPY scripts ./scripts

ENV NODE_ENV=production
EXPOSE 8080

CMD ["node", "--import", "tsx", "src/api/server.ts"]
